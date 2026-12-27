-- =====================================================================
-- Mumbai State of Walking: accounts, contributor tracking and admin roles
-- Run this once in Supabase: Dashboard > SQL Editor > New query > Run.
-- It is safe to run again; every step checks what already exists.
--
-- What it does
--   1. profiles table (one row per account: unique username + role)
--   2. user_id column on road_audits (which account submitted an audit)
--   3. Row-level security:
--        * anyone (signed in or not) can read audits and submit new ones
--        * only admins can edit or delete audits
--        * people can read and rename their own profile; admins can read all
--   4. Admin functions used by the site: admin_list_users, admin_set_user_role
--   5. Public leaderboard: public_leaderboard_names() (people can opt out)
--   6. Flags: anyone can flag an audit; only admins can see and close flags
--   6b. Overlapping road pairs that admins decided to keep as separate roads
--   7. Moderators: edit ratings and close flags (no deleting); their flags get priority
--
-- IMPORTANT: step 3 REMOVES every existing policy on road_audits and replaces
-- it with the rules above, so that an old "authenticated users can update"
-- policy cannot keep giving edit rights to every new sign-up.
-- =====================================================================

-- ---------- 1. Profiles ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  role text not null default 'contributor' check (role in ('contributor', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Usernames: 3-20 lowercase letters, numbers or underscores, unique
alter table public.profiles add column if not exists username text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_format') then
    alter table public.profiles
      add constraint profiles_username_format check (username is null or username ~ '^[a-z0-9_]{3,20}$');
  end if;
end $$;

create unique index if not exists profiles_username_unique on public.profiles (username);

-- Picks a free username: the requested one if valid and free, else the requested one
-- (or one built from the email, or 'walker') with a number added until it is unique.
create or replace function public.pick_username(requested text, email text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  base text;
  candidate text;
  n int := 0;
begin
  candidate := lower(trim(coalesce(requested, '')));
  if candidate ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles where username = candidate) then
    return candidate;
  end if;

  -- Requested name taken? Try it with a number added; otherwise start from the email
  if candidate ~ '^[a-z0-9_]{3,20}$' then
    base := candidate;
  else
    base := regexp_replace(lower(split_part(coalesce(email, ''), '@', 1)), '[^a-z0-9_]', '', 'g');
  end if;
  if length(base) < 3 then base := 'walker'; end if;
  base := left(base, 15);
  candidate := base;
  while exists (select 1 from public.profiles where username = candidate) loop
    n := n + 1;
    candidate := base || n::text;
  end loop;
  return candidate;
end;
$$;

-- Lets the sign-up form say "available / taken" (reveals nothing else)
create or replace function public.username_available(name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(trim(name)) ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles where username = lower(trim(name)));
$$;

-- Create a profile automatically for every new account
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  uname text;
begin
  uname := public.pick_username(new.raw_user_meta_data ->> 'username', new.email);
  insert into public.profiles (id, username, display_name)
  values (new.id, uname, uname)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Profiles for accounts that already existed before this script
insert into public.profiles (id)
select u.id from auth.users u
on conflict (id) do nothing;

-- Give every account without a username one based on its email (one at a time, so each is unique)
do $$
declare r record; uname text;
begin
  for r in
    select p.id, u.email from public.profiles p join auth.users u on u.id = p.id
    where p.username is null
    order by p.created_at
  loop
    uname := public.pick_username(null, r.email);
    update public.profiles set username = uname, display_name = coalesce(display_name, uname) where id = r.id;
  end loop;
end $$;

-- Is the current user an admin? (security definer avoids RLS recursion)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Users may only change their username/display name; roles change through admin_set_user_role()
revoke update on public.profiles from authenticated, anon;
alter table public.profiles add column if not exists show_on_leaderboard boolean not null default true;
grant update (username, display_name, show_on_leaderboard) on public.profiles to authenticated;
grant select on public.profiles to authenticated;

-- ---------- 2. Who submitted each audit ----------
alter table public.road_audits
  add column if not exists user_id uuid references auth.users (id) on delete set null default auth.uid();

alter table public.road_audits
  add column if not exists accessibility numeric;

create index if not exists road_audits_user_id_idx on public.road_audits (user_id);

-- ---------- 3. Row-level security on road_audits ----------
alter table public.road_audits enable row level security;

do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'road_audits'
  loop
    execute format('drop policy %I on public.road_audits', p.policyname);
  end loop;
end $$;

-- Everyone can see the audits (the map and analysis are public)
create policy "audits: public read" on public.road_audits
  for select to anon, authenticated
  using (true);

-- Everyone can submit. Signed-out audits carry no user_id; signed-in audits
-- can only be credited to the person submitting them (admins may save any).
create policy "audits: anyone can submit" on public.road_audits
  for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid() or public.is_admin());

-- Only admins can edit or delete
create policy "audits: admins update" on public.road_audits
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "audits: admins delete" on public.road_audits
  for delete to authenticated
  using (public.is_admin());

grant select, insert on public.road_audits to anon;
grant select, insert, update, delete on public.road_audits to authenticated;

-- ---------- 4. Admin functions ----------
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (id uuid, email text, username text, display_name text, role text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can list users';
  end if;
  return query
    select p.id, u.email::text, p.username, p.display_name, p.role, p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    order by p.created_at desc;
end;
$$;

create or replace function public.admin_set_user_role(target_user uuid, new_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change roles';
  end if;
  if new_role not in ('contributor', 'admin') then
    raise exception 'Role must be contributor or admin';
  end if;
  if target_user = auth.uid() then
    raise exception 'Ask another admin to change your own role';
  end if;
  update public.profiles set role = new_role where id = target_user;
end;
$$;

revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
revoke all on function public.pick_username(text, text) from public, anon, authenticated;
grant execute on function public.username_available(text) to anon, authenticated;

-- ---------- 4b. Footpath width option, road size and side as their own columns ----------
-- Distinguishes "No footpath, people walk among traffic" (none), "< 0.9 m" (lt_0_9),
-- "No footpath, pedestrian-only street" (pedestrian) and the other width bands.
alter table public.road_audits add column if not exists width_band text;
update public.road_audits
  set width_band = audit_json ->> 'widthBandCode'
  where width_band is null and audit_json ? 'widthBandCode';

-- Road size: pedestrian, lane (1 lane), 2, 4 or 6plus vehicle lanes in both directions
alter table public.road_audits add column if not exists road_size text;
update public.road_audits
  set road_size = audit_json ->> 'roadSize'
  where road_size is null and audit_json ? 'roadSize';

-- Side of the road a rating covers: 'both', or 'N', 'S', 'E', 'W' for one side
alter table public.road_audits add column if not exists road_side text;
update public.road_audits
  set road_side = case when audit_json ->> 'sideMode' = 'one' and audit_json ->> 'side' in ('N', 'S', 'E', 'W')
                       then audit_json ->> 'side' else 'both' end
  where road_side is null;

-- ---------- 5. Public leaderboard ----------
-- Returns only usernames of people who have submitted at least one audit and
-- have not switched off "Show me on the leaderboard". Emails are never exposed.
create or replace function public.public_leaderboard_names()
returns table (id uuid, username text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username
  from public.profiles p
  where p.show_on_leaderboard
    and p.username is not null
    and exists (select 1 from public.road_audits a where a.user_id = p.id);
$$;

revoke all on function public.public_leaderboard_names() from public;
grant execute on function public.public_leaderboard_names() to anon, authenticated;

-- ---------- 6. Flags on audits ----------
create table if not exists public.audit_flags (
  id bigint generated always as identity primary key,
  audit_id text not null,
  reason text not null check (reason in ('location', 'scores', 'duplicate', 'inappropriate', 'other')),
  note text check (note is null or char_length(note) <= 500),
  user_id uuid references auth.users (id) on delete set null default auth.uid(),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null
);

create index if not exists audit_flags_open_idx on public.audit_flags (status, created_at desc);

-- Remove a flag when its audit is deleted (skipped if road_audits.id is not a key)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'audit_flags_audit_fk') then
    begin
      alter table public.audit_flags
        add constraint audit_flags_audit_fk foreign key (audit_id) references public.road_audits (id) on delete cascade;
    exception when others then
      raise notice 'audit_flags: no foreign key added (%)', sqlerrm;
    end;
  end if;
end $$;

alter table public.audit_flags enable row level security;

drop policy if exists "flags: anyone can flag" on public.audit_flags;
create policy "flags: anyone can flag" on public.audit_flags
  for insert to anon, authenticated
  with check (
    status = 'open' and resolved_at is null and resolved_by is null
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists "flags: admins read" on public.audit_flags;
create policy "flags: admins read" on public.audit_flags
  for select to authenticated
  using (public.is_admin());

drop policy if exists "flags: admins update" on public.audit_flags;
create policy "flags: admins update" on public.audit_flags
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "flags: admins delete" on public.audit_flags;
create policy "flags: admins delete" on public.audit_flags
  for delete to authenticated
  using (public.is_admin());

revoke all on public.audit_flags from anon, authenticated;
grant insert (audit_id, reason, note) on public.audit_flags to anon, authenticated;
grant select, update, delete on public.audit_flags to authenticated;

-- ---------- 6b. Overlapping roads marked "keep both" ----------
-- When two rated roads overlap on the map but are genuinely different stretches,
-- an admin can mark the pair so it is not listed again. road_a is always the smaller road id.
create table if not exists public.road_overlap_decisions (
  road_a int not null,
  road_b int not null,
  decision text not null default 'keep_both' check (decision in ('keep_both')),
  decided_by uuid references auth.users (id) on delete set null default auth.uid(),
  decided_at timestamptz not null default now(),
  primary key (road_a, road_b),
  check (road_a < road_b)
);

alter table public.road_overlap_decisions enable row level security;

drop policy if exists "overlaps: admins read" on public.road_overlap_decisions;
create policy "overlaps: admins read" on public.road_overlap_decisions
  for select to authenticated using (public.is_admin());

drop policy if exists "overlaps: admins insert" on public.road_overlap_decisions;
create policy "overlaps: admins insert" on public.road_overlap_decisions
  for insert to authenticated with check (public.is_admin());

drop policy if exists "overlaps: admins delete" on public.road_overlap_decisions;
create policy "overlaps: admins delete" on public.road_overlap_decisions
  for delete to authenticated using (public.is_admin());

revoke all on public.road_overlap_decisions from anon, authenticated;
grant select, insert, delete on public.road_overlap_decisions to authenticated;

-- ---------- 6c. Junction ratings ----------
-- Ratings of how safe a junction is to cross. Kept apart from road_audits so street
-- scores, road parts and trends never mix with junctions. Same access rules as road_audits:
-- everyone reads, anyone submits, only admins edit or delete.
create table if not exists public.junction_audits (
  id text primary key,
  junction_id int not null,
  junction_name text not null,
  lat double precision not null,
  lng double precision not null,
  audit_date date,
  score numeric,
  audit_json jsonb not null,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists junction_audits_junction_idx on public.junction_audits (junction_id);
create index if not exists junction_audits_user_idx on public.junction_audits (user_id);

alter table public.junction_audits enable row level security;

drop policy if exists "junctions: public read" on public.junction_audits;
create policy "junctions: public read" on public.junction_audits
  for select to anon, authenticated using (true);

drop policy if exists "junctions: anyone can submit" on public.junction_audits;
create policy "junctions: anyone can submit" on public.junction_audits
  for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid() or public.is_admin());

drop policy if exists "junctions: admins update" on public.junction_audits;
create policy "junctions: admins update" on public.junction_audits
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "junctions: admins delete" on public.junction_audits;
create policy "junctions: admins delete" on public.junction_audits
  for delete to authenticated using (public.is_admin());

grant select, insert on public.junction_audits to anon;
grant select, insert, update, delete on public.junction_audits to authenticated;

-- Leaderboard names: also people who have only rated junctions
create or replace function public.public_leaderboard_names()
returns table (id uuid, username text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username
  from public.profiles p
  where p.show_on_leaderboard
    and p.username is not null
    and (exists (select 1 from public.road_audits a where a.user_id = p.id)
         or exists (select 1 from public.junction_audits j where j.user_id = p.id));
$$;
revoke all on function public.public_leaderboard_names() from public;
grant execute on function public.public_leaderboard_names() to anon, authenticated;

-- ---------- 7. Make yourselves admins ----------
-- Each of you: create accounts on the site first, then run this
-- with your own email addresses. After that, grant admin from the site's
-- Account page instead.
--
-- update public.profiles set role = 'admin'
-- where id in (select id from auth.users where email in ('you@walkingproject.org', 'colleague@walkingproject.org'));
--
-- or by username:
-- update public.profiles set role = 'admin' where username in ('your_username', 'colleague_username');

-- ---------- 7. Moderators ----------
-- A third role between contributor and admin. Moderators can edit any street or junction
-- rating and work through the flag queue (mark fixed / dismiss). They cannot delete ratings,
-- merge roads or change roles. Flags raised by moderators and admins are marked so the
-- admin dashboard lists them first.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('contributor', 'moderator', 'admin'));

-- Admin or moderator?
create or replace function public.is_moderator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('moderator', 'admin')
  );
$$;
grant execute on function public.is_moderator() to anon, authenticated;

-- Admins can now also grant the moderator role
create or replace function public.admin_set_user_role(target_user uuid, new_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change roles';
  end if;
  if new_role not in ('contributor', 'moderator', 'admin') then
    raise exception 'Role must be contributor, moderator or admin';
  end if;
  if target_user = auth.uid() then
    raise exception 'Ask another admin to change your own role';
  end if;
  update public.profiles set role = new_role where id = target_user;
end;
$$;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;

-- Editing: admins and moderators. Deleting stays admin-only (policies above).
drop policy if exists "audits: admins update" on public.road_audits;
drop policy if exists "audits: editors update" on public.road_audits;
create policy "audits: editors update" on public.road_audits
  for update to authenticated
  using (public.is_moderator())
  with check (public.is_moderator());

drop policy if exists "junctions: admins update" on public.junction_audits;
drop policy if exists "junctions: editors update" on public.junction_audits;
create policy "junctions: editors update" on public.junction_audits
  for update to authenticated
  using (public.is_moderator())
  with check (public.is_moderator());

-- An edit by a moderator never moves a rating to another account
create or replace function public.keep_rating_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    new.user_id := old.user_id;
  end if;
  return new;
end;
$$;
drop trigger if exists road_audits_keep_owner on public.road_audits;
create trigger road_audits_keep_owner before update on public.road_audits
  for each row execute function public.keep_rating_owner();
drop trigger if exists junction_audits_keep_owner on public.junction_audits;
create trigger junction_audits_keep_owner before update on public.junction_audits
  for each row execute function public.keep_rating_owner();

-- Flags: remember the role of whoever raised them (set by the database, not the browser)
alter table public.audit_flags add column if not exists reporter_role text;
create or replace function public.set_flag_reporter_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.reporter_role := (select role from public.profiles where id = auth.uid());
  return new;
end;
$$;
drop trigger if exists audit_flags_reporter_role on public.audit_flags;
create trigger audit_flags_reporter_role before insert on public.audit_flags
  for each row execute function public.set_flag_reporter_role();

drop policy if exists "flags: admins read" on public.audit_flags;
drop policy if exists "flags: editors read" on public.audit_flags;
create policy "flags: editors read" on public.audit_flags
  for select to authenticated
  using (public.is_moderator());

drop policy if exists "flags: admins update" on public.audit_flags;
drop policy if exists "flags: editors update" on public.audit_flags;
create policy "flags: editors update" on public.audit_flags
  for update to authenticated
  using (public.is_moderator())
  with check (public.is_moderator());

-- Closing a flag changes only its status; the flag itself stays as it was raised
revoke update on public.audit_flags from authenticated;
grant update (status, resolved_at, resolved_by) on public.audit_flags to authenticated;


-- ===================================================================
-- Score columns (same as supabase-scores.sql, which can also be run on its own)
-- ===================================================================
-- (street ratings in road_audits, junction ratings in junction_audits)
-- ---------------------------------------------------------------------------
-- Safe to run more than once. Run it in Supabase: SQL Editor > New query > paste > Run.
-- It only adds columns and fills them in for ratings already saved; nothing is deleted.
--
-- Parameter scores (0 to 100):
--   score_footpath, score_clear_path, score_level, score_surface, score_crossing,
--   score_shade, score_cleanliness, score_noise
--   (personal_safety and accessibility already have columns)
-- Part scores (0 to 100; empty when the part was marked "none" or "can't tell",
-- or the rating was made before that parameter was split):
--   safety_eyes (already exists), safety_lighting_score,
--   crossing_across, crossing_along, shade_cover, shade_rest,
--   level_ramps, level_path, access_wheels, access_sight
-- Choices:
--   crossing_where  junction | midblock | both | none
--   access_checked  any of wheelchair, pram, stick, sight
--   surface_unpaved true when there is no footpath and the road edge is bare soil or gravel

alter table public.road_audits add column if not exists score_footpath numeric;
alter table public.road_audits add column if not exists score_clear_path numeric;
alter table public.road_audits add column if not exists score_level numeric;
alter table public.road_audits add column if not exists score_surface numeric;
alter table public.road_audits add column if not exists score_crossing numeric;
alter table public.road_audits add column if not exists score_shade numeric;
alter table public.road_audits add column if not exists score_cleanliness numeric;
alter table public.road_audits add column if not exists score_noise numeric;
alter table public.road_audits add column if not exists safety_lighting_score numeric;
alter table public.road_audits add column if not exists crossing_across numeric;
alter table public.road_audits add column if not exists crossing_along numeric;
alter table public.road_audits add column if not exists shade_cover numeric;
alter table public.road_audits add column if not exists shade_rest numeric;
alter table public.road_audits add column if not exists level_ramps numeric;
alter table public.road_audits add column if not exists level_path numeric;
alter table public.road_audits add column if not exists access_wheels numeric;
alter table public.road_audits add column if not exists access_sight numeric;
alter table public.road_audits add column if not exists crossing_where text;
alter table public.road_audits add column if not exists access_checked text[];
alter table public.road_audits add column if not exists surface_unpaved boolean;

-- Fill in ratings already saved, from what is stored in audit_json.
-- A text value that isn't a number becomes empty instead of stopping the script.
create or replace function public.sow_num(v text) returns numeric
language sql immutable as $$
  select case when v ~ '^-?[0-9]+(\.[0-9]+)?$' then v::numeric end
$$;

update public.road_audits a set
  score_footpath    = coalesce(a.score_footpath,    public.sow_num(a.audit_json #>> '{scores,footpath}')),
  score_clear_path  = coalesce(a.score_clear_path,  public.sow_num(a.audit_json #>> '{scores,continuity}')),
  score_level       = coalesce(a.score_level,       public.sow_num(a.audit_json #>> '{scores,level}')),
  score_surface     = coalesce(a.score_surface,     public.sow_num(a.audit_json #>> '{scores,surface}')),
  score_crossing    = coalesce(a.score_crossing,    public.sow_num(a.audit_json #>> '{scores,intersection}')),
  score_shade       = coalesce(a.score_shade,       public.sow_num(a.audit_json #>> '{scores,shade}')),
  score_cleanliness = coalesce(a.score_cleanliness, public.sow_num(a.audit_json #>> '{scores,cleanliness}')),
  score_noise       = coalesce(a.score_noise,       public.sow_num(a.audit_json #>> '{scores,noise}')),
  safety_lighting_score = coalesce(a.safety_lighting_score, case a.audit_json #>> '{safetyDetail,lighting}'
      when 'well' then 100 when 'mostly' then 75 when 'patchy' then 50 when 'unlit' then 0 end),
  -- before the split, the single crossing score was about crossing the road
  crossing_across = coalesce(a.crossing_across, public.sow_num(a.audit_json #>> '{crossingDetail,across}'),
      case when a.audit_json -> 'crossingDetail' is null then public.sow_num(a.audit_json #>> '{scores,intersection}') end),
  crossing_along  = coalesce(a.crossing_along, case a.audit_json #>> '{crossingDetail,along}'
      when 'continuous' then 100 when 'ramped' then 75 when 'kerbs' then 50 when 'fast' then 25 when 'unsafe' then 0 end),
  -- part choices are stored as a letter and the score, e.g. s75, r50, k100, l25, m75, v0
  shade_cover   = coalesce(a.shade_cover,   public.sow_num(substring(a.audit_json #>> '{shadeDetail,shade}' from '^s([0-9]+)$'))),
  shade_rest    = coalesce(a.shade_rest,    public.sow_num(substring(a.audit_json #>> '{shadeDetail,rest}'  from '^r([0-9]+)$'))),
  level_ramps   = coalesce(a.level_ramps,   public.sow_num(substring(a.audit_json #>> '{levelDetail,ramps}' from '^k([0-9]+)$'))),
  level_path    = coalesce(a.level_path,    public.sow_num(substring(a.audit_json #>> '{levelDetail,path}'  from '^l([0-9]+)$'))),
  access_wheels = coalesce(a.access_wheels, public.sow_num(substring(a.audit_json #>> '{accessDetail,move}' from '^m([0-9]+)$'))),
  access_sight  = coalesce(a.access_sight,  public.sow_num(substring(a.audit_json #>> '{accessDetail,sight}' from '^v([0-9]+)$'))),
  crossing_where = coalesce(a.crossing_where, nullif(a.audit_json ->> 'crossingWhere', '')),
  access_checked = coalesce(a.access_checked, case when jsonb_typeof(a.audit_json -> 'accessChecked') = 'array'
      and jsonb_array_length(a.audit_json -> 'accessChecked') > 0
      then array(select jsonb_array_elements_text(a.audit_json -> 'accessChecked')) end),
  surface_unpaved = coalesce(a.surface_unpaved, a.audit_json ->> 'widthBandCode' = 'none' and coalesce((a.audit_json ->> 'surfaceUnpaved')::boolean, false));

-- Check: how many ratings now have each score
select count(*) as ratings,
  count(score_footpath) as footpath, count(score_clear_path) as clear_path, count(score_level) as level,
  count(score_crossing) as crossing, count(crossing_along) as crossing_along,
  count(shade_cover) as shade_cover, count(access_wheels) as access_wheels,
  count(*) filter (where surface_unpaved) as unpaved_edges
from public.road_audits;


-- ===================================================================
-- Junction ratings (junction_audits)
-- ===================================================================
-- junction_type   signal | none | roundabout | police
-- arms            3 | 4 | 5plus
-- Question scores (0 to 100): score_signal (signalised junctions only), score_calming
--   (no signals, roundabout or traffic police), score_distance, score_markings, score_turning,
--   score_ramps, score_visibility, score_waiting, score_corners, score_lighting, score_shade, score_surface
-- Part scores (0 to 100; empty for "can't tell" / "not needed"):
--   signal_wait, signal_green, signal_residual, signal_access,
--   calming_yield, calming_calm, calming_needs,
--   distance_lanes, distance_refuge, markings_zebra, markings_desire, ramps_ramps, ramps_rails, ramps_obstr
-- Measured seconds (optional, signalised only): wait_seconds, walk_seconds

alter table public.junction_audits add column if not exists junction_type text;
alter table public.junction_audits add column if not exists arms text;
alter table public.junction_audits add column if not exists score_signal numeric;
alter table public.junction_audits add column if not exists signal_wait numeric;
alter table public.junction_audits add column if not exists signal_green numeric;
alter table public.junction_audits add column if not exists signal_residual numeric;
alter table public.junction_audits add column if not exists signal_access numeric;
alter table public.junction_audits add column if not exists score_calming numeric;
alter table public.junction_audits add column if not exists calming_yield numeric;
alter table public.junction_audits add column if not exists calming_calm numeric;
alter table public.junction_audits add column if not exists calming_needs numeric;
alter table public.junction_audits add column if not exists score_distance numeric;
alter table public.junction_audits add column if not exists distance_lanes numeric;
alter table public.junction_audits add column if not exists distance_refuge numeric;
alter table public.junction_audits add column if not exists score_markings numeric;
alter table public.junction_audits add column if not exists markings_zebra numeric;
alter table public.junction_audits add column if not exists markings_desire numeric;
alter table public.junction_audits add column if not exists score_turning numeric;
alter table public.junction_audits add column if not exists score_ramps numeric;
alter table public.junction_audits add column if not exists ramps_ramps numeric;
alter table public.junction_audits add column if not exists footpaths text;
alter table public.junction_audits add column if not exists locality text;
alter table public.junction_audits add column if not exists viaduct text;
alter table public.junction_audits add column if not exists distance_corners numeric;
alter table public.junction_audits add column if not exists distance_raccess numeric;
alter table public.junction_audits add column if not exists corners_spread numeric;
alter table public.junction_audits add column if not exists corner_items text[];
alter table public.junction_audits add column if not exists score_access numeric;
alter table public.junction_audits add column if not exists access_items text[];
alter table public.junction_audits add column if not exists ramps_rails numeric;
alter table public.junction_audits add column if not exists ramps_obstr numeric;
alter table public.junction_audits add column if not exists score_visibility numeric;
alter table public.junction_audits add column if not exists score_waiting numeric;
alter table public.junction_audits add column if not exists score_corners numeric;
alter table public.junction_audits add column if not exists score_lighting numeric;
alter table public.junction_audits add column if not exists score_shade numeric;
alter table public.junction_audits add column if not exists score_surface numeric;
alter table public.junction_audits add column if not exists wait_seconds numeric;
alter table public.junction_audits add column if not exists walk_seconds numeric;

update public.junction_audits j set
  junction_type = coalesce(j.junction_type, nullif(j.audit_json ->> 'junctionType', '')),
  arms = coalesce(j.arms, nullif(j.audit_json ->> 'arms', '')),
  score_signal = coalesce(j.score_signal, public.sow_num(j.audit_json #>> '{scores,j_signal}')),
  signal_wait = coalesce(j.signal_wait, public.sow_num(j.audit_json #>> '{subScores,j_signal_wait}')),
  signal_green = coalesce(j.signal_green, public.sow_num(j.audit_json #>> '{subScores,j_signal_green}')),
  signal_residual = coalesce(j.signal_residual, public.sow_num(j.audit_json #>> '{subScores,j_signal_residual}')),
  signal_access = coalesce(j.signal_access, public.sow_num(j.audit_json #>> '{subScores,j_signal_access}')),
  score_calming = coalesce(j.score_calming, public.sow_num(j.audit_json #>> '{scores,j_calming}')),
  calming_yield = coalesce(j.calming_yield, public.sow_num(j.audit_json #>> '{subScores,j_calming_yield}')),
  calming_calm = coalesce(j.calming_calm, public.sow_num(j.audit_json #>> '{subScores,j_calming_calm}')),
  calming_needs = coalesce(j.calming_needs, public.sow_num(j.audit_json #>> '{subScores,j_calming_needs}')),
  score_distance = coalesce(j.score_distance, public.sow_num(j.audit_json #>> '{scores,j_distance}')),
  distance_lanes = coalesce(j.distance_lanes, public.sow_num(j.audit_json #>> '{subScores,j_distance_lanes}')),
  distance_refuge = coalesce(j.distance_refuge, public.sow_num(j.audit_json #>> '{subScores,j_distance_refuge}')),
  score_markings = coalesce(j.score_markings, public.sow_num(j.audit_json #>> '{scores,j_markings}')),
  markings_zebra = coalesce(j.markings_zebra, public.sow_num(j.audit_json #>> '{subScores,j_markings_zebra}')),
  markings_desire = coalesce(j.markings_desire, public.sow_num(j.audit_json #>> '{subScores,j_markings_desire}')),
  score_turning = coalesce(j.score_turning, public.sow_num(j.audit_json #>> '{scores,j_turning}')),
  score_ramps = coalesce(j.score_ramps, public.sow_num(j.audit_json #>> '{scores,j_ramps}')),
  ramps_ramps = coalesce(j.ramps_ramps, public.sow_num(j.audit_json #>> '{subScores,j_ramps_ramps}')),
  footpaths = coalesce(j.footpaths, j.audit_json->>'footpaths'),
  locality = coalesce(j.locality, nullif(j.audit_json->>'locality', '')),
  viaduct = coalesce(j.viaduct, j.audit_json->>'viaduct'),
  distance_corners = coalesce(j.distance_corners, public.sow_num(j.audit_json #>> '{subScores,j_distance_corners}')),
  distance_raccess = coalesce(j.distance_raccess, public.sow_num(j.audit_json #>> '{subScores,j_distance_raccess}')),
  score_access = coalesce(j.score_access, public.sow_num(j.audit_json #>> '{scores,j_access}')),
  access_items = coalesce(j.access_items, case when jsonb_typeof(j.audit_json->'accessItems') = 'array'
    and jsonb_array_length(j.audit_json->'accessItems') > 0 then array(select jsonb_array_elements_text(j.audit_json->'accessItems')) end),
  corners_spread = coalesce(j.corners_spread, public.sow_num(j.audit_json #>> '{subScores,j_corners_spread}')),
  corner_items = coalesce(j.corner_items, case when jsonb_typeof(j.audit_json->'cornerItems') = 'array' and jsonb_array_length(j.audit_json->'cornerItems') > 0 then array(select jsonb_array_elements_text(j.audit_json->'cornerItems')) end),
  ramps_rails = coalesce(j.ramps_rails, public.sow_num(j.audit_json #>> '{subScores,j_ramps_rails}')),
  ramps_obstr = coalesce(j.ramps_obstr, public.sow_num(j.audit_json #>> '{subScores,j_ramps_obstr}')),
  score_visibility = coalesce(j.score_visibility, public.sow_num(j.audit_json #>> '{scores,j_visibility}')),
  score_waiting = coalesce(j.score_waiting, public.sow_num(j.audit_json #>> '{scores,j_waiting}')),
  score_corners = coalesce(j.score_corners, public.sow_num(j.audit_json #>> '{scores,j_corners}')),
  score_lighting = coalesce(j.score_lighting, public.sow_num(j.audit_json #>> '{scores,j_lighting}')),
  score_shade = coalesce(j.score_shade, public.sow_num(j.audit_json #>> '{scores,j_shade}')),
  score_surface = coalesce(j.score_surface, public.sow_num(j.audit_json #>> '{scores,j_surface}')),
  wait_seconds = coalesce(j.wait_seconds, public.sow_num(j.audit_json #>> '{timing,waitSec}')),
  walk_seconds = coalesce(j.walk_seconds, public.sow_num(j.audit_json #>> '{timing,greenSec}'));

-- Check: how many junction ratings now have each score
select count(*) as junction_ratings, count(junction_type) as with_type,
  count(score_signal) as signal, count(score_calming) as calming, count(distance_refuge) as refuge, count(wait_seconds) as timed
from public.junction_audits;

-- =====================================================================
-- Neighbourhood names: people suggest new names, admins approve, merge or reject them.
-- Run once in the Supabase SQL editor. Safe to run again.
--
-- When someone rates a road with a neighbourhood that is not on the list (neighbourhoods.json),
-- the rating saves with the typed name and the name is sent here as a pending suggestion.
-- Admins then:
--   approve  - the name joins the list for everyone (status 'approved', with its area group)
--   merge    - the name is a variant of an existing one; its ratings move to that name (status 'merged')
--   reject   - the name stays on its ratings but is not added to the list (status 'rejected')

create table if not exists public.neighbourhood_suggestions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  name_key text not null,
  area_group text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'merged', 'rejected')),
  merged_into text,
  suggested_by uuid references auth.users (id) on delete set null,
  suggested_by_name text,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
-- One row per name (same spelling rules as the site: case, brackets and "Mumbai" ignored)
create unique index if not exists neighbourhood_suggestions_key_idx on public.neighbourhood_suggestions (name_key);
create index if not exists neighbourhood_suggestions_status_idx on public.neighbourhood_suggestions (status);

alter table public.neighbourhood_suggestions enable row level security;

-- Everyone can read approved and merged names (the site adds them to the list); admins and the
-- person who suggested a name can also see pending and rejected ones.
drop policy if exists "nb suggestions: read" on public.neighbourhood_suggestions;
create policy "nb suggestions: read" on public.neighbourhood_suggestions
  for select to anon, authenticated
  using (status in ('approved', 'merged') or public.is_admin() or (suggested_by is not null and suggested_by = auth.uid()));

-- Anyone who can submit a rating can suggest a name, only as pending and only as themselves
drop policy if exists "nb suggestions: suggest" on public.neighbourhood_suggestions;
create policy "nb suggestions: suggest" on public.neighbourhood_suggestions
  for insert to anon, authenticated
  with check (status = 'pending' and merged_into is null and reviewed_by is null
              and (suggested_by is null or suggested_by = auth.uid()));

-- Only admins decide
drop policy if exists "nb suggestions: admins update" on public.neighbourhood_suggestions;
create policy "nb suggestions: admins update" on public.neighbourhood_suggestions
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "nb suggestions: admins delete" on public.neighbourhood_suggestions;
create policy "nb suggestions: admins delete" on public.neighbourhood_suggestions
  for delete to authenticated using (public.is_admin());

grant select, insert on public.neighbourhood_suggestions to anon, authenticated;
grant update, delete on public.neighbourhood_suggestions to authenticated;

-- Keep offensive names out, using the word list from supabase-moderation.sql when it has been run
create or replace function public.sow_check_neighbourhood_name()
returns trigger
language plpgsql
set search_path = public
as $$
declare bad boolean := false;
begin
  new.name := regexp_replace(btrim(new.name), '\s+', ' ', 'g');
  if to_regprocedure('public.sow_has_profanity(text)') is not null then
    execute 'select public.sow_has_profanity($1) or public.sow_has_profanity($2)'
      into bad using new.name, coalesce(new.suggested_by_name, '');
  end if;
  if bad then
    raise exception 'Please remove offensive language before saving.';
  end if;
  return new;
end;
$$;

drop trigger if exists sow_check_neighbourhood_name on public.neighbourhood_suggestions;
create trigger sow_check_neighbourhood_name
  before insert or update on public.neighbourhood_suggestions
  for each row execute function public.sow_check_neighbourhood_name();

-- =====================================================================
-- Walking feed (same as supabase-feed.sql)
-- =====================================================================
-- Mumbai State of Walking: the walking feed (short posts on the leaderboard page)
-- ---------------------------------------------------------------------------
-- Signed-in people can post up to 300 characters, optionally about a road or junction
-- they rated. Others can react ("I walked this too") and report a post. Admins and
-- moderators can hide posts; admins can mute people. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.
--
-- Rules the database itself enforces (not just the page):
--   * only signed-in people post, always as themselves
--   * 1 to 300 characters, no links, no offensive words (uses supabase-moderation.sql's list)
--   * at most 5 posts an hour per person
--   * muted people cannot post
--   * hidden posts are seen only by their author and by admins and moderators

-- ---------- Helpers (the same as in supabase-setup.sql; added here so this file runs on its own) ----------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
create or replace function public.is_moderator()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('moderator', 'admin'));
$$;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_moderator() to anon, authenticated;

-- ---------- Tables ----------
create table if not exists public.feed_posts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  username text,
  body text not null check (char_length(btrim(body)) between 1 and 300),
  place_kind text check (place_kind in ('road', 'junction')),
  place_id text check (place_id is null or char_length(place_id) <= 40),
  place_name text check (place_name is null or char_length(place_name) <= 120),
  created_at timestamptz not null default now(),
  hidden boolean not null default false,
  hidden_by uuid references auth.users (id) on delete set null,
  hidden_at timestamptz
);
create index if not exists feed_posts_created_idx on public.feed_posts (created_at desc);
create index if not exists feed_posts_user_idx on public.feed_posts (user_id, created_at desc);

create table if not exists public.feed_reactions (
  post_id bigint not null references public.feed_posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.feed_reports (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.feed_posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 300),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);
create index if not exists feed_reports_status_idx on public.feed_reports (status);

create table if not exists public.feed_mutes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  muted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- Checks on every new post ----------
create or replace function public.sow_feed_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare bad boolean := false; recent int;
begin
  if auth.uid() is null then
    raise exception 'Sign in to post.';
  end if;
  new.user_id := auth.uid();
  new.hidden := false; new.hidden_by := null; new.hidden_at := null;
  new.created_at := now();
  new.body := btrim(regexp_replace(new.body, '[\r\n]{3,}', E'\n\n', 'g'));
  select username into new.username from public.profiles where id = auth.uid();
  if exists (select 1 from public.feed_mutes where user_id = auth.uid()) then
    raise exception 'You cannot post right now. Write to info@walkingproject.org if you think this is a mistake.';
  end if;
  if new.body ~* '(https?://|www\.|\m[a-z0-9-]+\.(com|in|org|net|io|co|me|ly|xyz)\M)' then
    raise exception 'Links are not allowed in posts.';
  end if;
  if to_regprocedure('public.sow_has_profanity(text)') is not null then
    execute 'select public.sow_has_profanity($1) or public.sow_has_profanity($2)'
      into bad using new.body, coalesce(new.place_name, '');
  end if;
  if bad then
    raise exception 'Please remove offensive language before posting.' using errcode = 'check_violation';
  end if;
  select count(*) into recent from public.feed_posts
    where user_id = auth.uid() and created_at > now() - interval '1 hour';
  if recent >= 5 then
    raise exception 'You have posted 5 times in the last hour. Please wait a little.';
  end if;
  return new;
end;
$$;
drop trigger if exists sow_feed_before_insert on public.feed_posts;
create trigger sow_feed_before_insert before insert on public.feed_posts
  for each row execute function public.sow_feed_before_insert();

-- Staff can only hide or show a post, never change what it says
create or replace function public.sow_feed_before_update()
returns trigger
language plpgsql
as $$
begin
  new.user_id := old.user_id; new.username := old.username; new.body := old.body;
  new.place_kind := old.place_kind; new.place_id := old.place_id; new.place_name := old.place_name;
  new.created_at := old.created_at;
  if new.hidden is distinct from old.hidden then
    new.hidden_by := case when new.hidden then auth.uid() else null end;
    new.hidden_at := case when new.hidden then now() else null end;
  end if;
  return new;
end;
$$;
drop trigger if exists sow_feed_before_update on public.feed_posts;
create trigger sow_feed_before_update before update on public.feed_posts
  for each row execute function public.sow_feed_before_update();

-- ---------- Who can see and do what ----------
alter table public.feed_posts enable row level security;
alter table public.feed_reactions enable row level security;
alter table public.feed_reports enable row level security;
alter table public.feed_mutes enable row level security;

drop policy if exists "feed: read" on public.feed_posts;
create policy "feed: read" on public.feed_posts for select
  using (not hidden or user_id = auth.uid() or public.is_moderator());
drop policy if exists "feed: post as yourself" on public.feed_posts;
create policy "feed: post as yourself" on public.feed_posts for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "feed: staff hide" on public.feed_posts;
create policy "feed: staff hide" on public.feed_posts for update to authenticated
  using (public.is_moderator()) with check (public.is_moderator());
drop policy if exists "feed: delete own or admin" on public.feed_posts;
create policy "feed: delete own or admin" on public.feed_posts for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "feed reactions: read" on public.feed_reactions;
create policy "feed reactions: read" on public.feed_reactions for select using (true);
drop policy if exists "feed reactions: add own" on public.feed_reactions;
create policy "feed reactions: add own" on public.feed_reactions for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "feed reactions: remove own" on public.feed_reactions;
create policy "feed reactions: remove own" on public.feed_reactions for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "feed reports: add own" on public.feed_reports;
create policy "feed reports: add own" on public.feed_reports for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "feed reports: staff or own read" on public.feed_reports;
create policy "feed reports: staff or own read" on public.feed_reports for select to authenticated
  using (user_id = auth.uid() or public.is_moderator());
drop policy if exists "feed reports: staff close" on public.feed_reports;
create policy "feed reports: staff close" on public.feed_reports for update to authenticated
  using (public.is_moderator()) with check (public.is_moderator());

drop policy if exists "feed mutes: read" on public.feed_mutes;
create policy "feed mutes: read" on public.feed_mutes for select to authenticated
  using (user_id = auth.uid() or public.is_moderator());
drop policy if exists "feed mutes: admins add" on public.feed_mutes;
create policy "feed mutes: admins add" on public.feed_mutes for insert to authenticated
  with check (public.is_admin());
drop policy if exists "feed mutes: admins remove" on public.feed_mutes;
create policy "feed mutes: admins remove" on public.feed_mutes for delete to authenticated
  using (public.is_admin());

grant select on public.feed_posts, public.feed_reactions to anon, authenticated;
grant insert, delete on public.feed_posts to authenticated;
grant update (hidden) on public.feed_posts to authenticated;
grant insert, delete on public.feed_reactions to authenticated;
grant select, insert on public.feed_reports to authenticated;
grant update (status) on public.feed_reports to authenticated;
grant select, insert, delete on public.feed_mutes to authenticated;

-- =====================================================================
-- Sponsor banners (same as supabase-sponsors.sql)
-- =====================================================================
-- Mumbai State of Walking: sponsor banners on the leaderboard page
-- ---------------------------------------------------------------------------
-- Admins upload sponsor banners (1200 x 400 pixels, PNG, JPG or WebP, up to 1 MB) with a
-- link, in Admin tools > Sponsors. Banners are stored in this project's own storage, so no
-- sponsor code or tracking runs on the site. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.

-- ---------- Helper (the same as in supabase-setup.sql; added here so this file runs on its own) ----------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Banners ----------
create table if not exists public.sponsor_ads (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  image_path text not null check (char_length(image_path) <= 200),
  link_url text check (link_url is null or (link_url ~* '^https://' and char_length(link_url) <= 500)),
  alt_text text check (alt_text is null or char_length(alt_text) <= 160),
  active boolean not null default true,
  sort int not null default 0,
  starts_on date,
  ends_on date,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);

alter table public.sponsor_ads enable row level security;

-- Everyone sees banners that are switched on and within their dates; admins see all
drop policy if exists "sponsors: read" on public.sponsor_ads;
create policy "sponsors: read" on public.sponsor_ads for select
  using (
    (active and (starts_on is null or starts_on <= current_date) and (ends_on is null or ends_on >= current_date))
    or public.is_admin()
  );
drop policy if exists "sponsors: admins add" on public.sponsor_ads;
create policy "sponsors: admins add" on public.sponsor_ads for insert to authenticated
  with check (public.is_admin());
drop policy if exists "sponsors: admins change" on public.sponsor_ads;
create policy "sponsors: admins change" on public.sponsor_ads for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "sponsors: admins remove" on public.sponsor_ads;
create policy "sponsors: admins remove" on public.sponsor_ads for delete to authenticated
  using (public.is_admin());

grant select on public.sponsor_ads to anon, authenticated;
grant insert, update, delete on public.sponsor_ads to authenticated;

-- ---------- Storage for the banner images ----------
-- A public bucket: anyone can view a banner by its address; only admins can add or remove one.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sponsors', 'sponsors', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

drop policy if exists "sponsors bucket: admins upload" on storage.objects;
create policy "sponsors bucket: admins upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'sponsors' and public.is_admin());
drop policy if exists "sponsors bucket: admins change" on storage.objects;
create policy "sponsors bucket: admins change" on storage.objects for update to authenticated
  using (bucket_id = 'sponsors' and public.is_admin()) with check (bucket_id = 'sponsors' and public.is_admin());
drop policy if exists "sponsors bucket: admins remove" on storage.objects;
create policy "sponsors bucket: admins remove" on storage.objects for delete to authenticated
  using (bucket_id = 'sponsors' and public.is_admin());
drop policy if exists "sponsors bucket: admins list" on storage.objects;
create policy "sponsors bucket: admins list" on storage.objects for select to authenticated
  using (bucket_id = 'sponsors' and public.is_admin());

-- =====================================================================
-- Nearby junctions kept separate (same as supabase-junction-pairs.sql)
-- =====================================================================
-- Mumbai State of Walking: remember junction pairs that admins decided to keep separate
-- ---------------------------------------------------------------------------
-- Admin tools > Nearby junctions lists junction pins that sit very close to each other and may
-- be the same junction. When an admin chooses "Keep both", the pair is saved here so it is not
-- listed again. Admins and moderators can both do this. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
grant execute on function public.is_admin() to anon, authenticated;
create or replace function public.is_moderator()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('moderator', 'admin'));
$$;
grant execute on function public.is_moderator() to anon, authenticated;

create table if not exists public.junction_pair_decisions (
  junction_a bigint not null,
  junction_b bigint not null,
  decision text not null default 'keep_both' check (decision in ('keep_both')),
  decided_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (junction_a, junction_b),
  check (junction_a < junction_b)
);

alter table public.junction_pair_decisions enable row level security;
drop policy if exists "junction pairs: admins read" on public.junction_pair_decisions;
drop policy if exists "junction pairs: admins add" on public.junction_pair_decisions;
drop policy if exists "junction pairs: admins remove" on public.junction_pair_decisions;
drop policy if exists "junction pairs: staff read" on public.junction_pair_decisions;
create policy "junction pairs: staff read" on public.junction_pair_decisions for select to authenticated
  using (public.is_moderator());
drop policy if exists "junction pairs: staff add" on public.junction_pair_decisions;
create policy "junction pairs: staff add" on public.junction_pair_decisions for insert to authenticated
  with check (public.is_moderator());
drop policy if exists "junction pairs: staff remove" on public.junction_pair_decisions;
create policy "junction pairs: staff remove" on public.junction_pair_decisions for delete to authenticated
  using (public.is_moderator());
grant select, insert, delete on public.junction_pair_decisions to authenticated;

-- =====================================================================
-- Activity log (same as supabase-activity.sql)
-- =====================================================================
-- Mumbai State of Walking: activity log for admins
-- ---------------------------------------------------------------------------
-- Records who changed what in the data, with the time: edits and deletions of ratings, ratings
-- moved by merges, role and username changes, flags closed, neighbourhood names approved or
-- rejected, overlapping roads and nearby junctions kept apart, feed posts hidden or deleted,
-- people muted, and sponsor banners added, changed or removed. New ratings are not logged.
-- The database writes the log itself, so nothing can skip it, and only admins can read it.
-- Shown in Admin tools > Activity. Safe to run more than once; tables that do not exist yet are
-- skipped (run this file again after adding them).
-- Run it in Supabase: SQL Editor > New query > paste > Run.

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
grant execute on function public.is_admin() to anon, authenticated;

create table if not exists public.admin_activity (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_name text,
  actor_role text,
  area text not null,          -- ratings | people | flags | names | roads | feed | sponsors
  action text not null,        -- edited | deleted | moved | role | username | closed | approved | rejected | kept_apart | hidden | shown | muted | unmuted | added | changed | removed
  target_table text not null,
  target_id text,
  summary text not null,
  details jsonb
);
create index if not exists admin_activity_at_idx on public.admin_activity (at desc);
create index if not exists admin_activity_area_idx on public.admin_activity (area, at desc);

alter table public.admin_activity enable row level security;
drop policy if exists "activity: admins read" on public.admin_activity;
create policy "activity: admins read" on public.admin_activity for select to authenticated
  using (public.is_admin());
-- No insert, update or delete policies: only the triggers below write to it.
revoke insert, update, delete on public.admin_activity from anon, authenticated;
grant select on public.admin_activity to authenticated;

create or replace function public.sow_log_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  r jsonb := coalesce(n, o);
  who uuid := auth.uid();
  who_name text; who_role text;
  v_area text; v_action text; v_summary text; v_id text;
  changed text[];
  label text;
begin
  select username, role into who_name, who_role from public.profiles where id = who;
  v_id := coalesce(r ->> 'id', r ->> 'user_id', nullif(concat_ws('|', r ->> 'road_a', r ->> 'road_b'), ''), nullif(concat_ws('|', r ->> 'junction_a', r ->> 'junction_b'), ''));
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into changed
    from jsonb_object_keys(n) k
    where k not in ('updated_at') and (o -> k) is distinct from (n -> k);
    if changed is null then return null; end if;  -- nothing really changed
  end if;

  if tg_table_name = 'road_audits' then
    v_area := 'ratings';
    label := coalesce(r #>> '{audit_json,roadName}', r ->> 'road_name', 'a road');
    if tg_op = 'DELETE' then
      v_action := 'deleted'; v_summary := format('Deleted street rating %s (%s)', v_id, label);
    elsif (o ->> 'road_id') is distinct from (n ->> 'road_id') then
      v_action := 'moved'; v_summary := format('Moved street rating %s from road #%s to #%s (%s)', v_id, o ->> 'road_id', n ->> 'road_id', label);
    else
      v_action := 'edited'; v_summary := format('Edited street rating %s (%s)', v_id, label);
    end if;
  elsif tg_table_name = 'junction_audits' then
    v_area := 'ratings';
    label := coalesce(r #>> '{audit_json,junctionName}', r ->> 'junction_name', 'a junction');
    if tg_op = 'DELETE' then
      v_action := 'deleted'; v_summary := format('Deleted junction rating %s (%s)', v_id, label);
    elsif (o ->> 'junction_id') is distinct from (n ->> 'junction_id') then
      v_action := 'moved'; v_summary := format('Moved junction rating %s from junction #%s to #%s (%s)', v_id, o ->> 'junction_id', n ->> 'junction_id', label);
    else
      v_action := 'edited'; v_summary := format('Edited junction rating %s (%s)', v_id, label);
    end if;
  elsif tg_table_name = 'profiles' then
    v_area := 'people';
    if tg_op <> 'UPDATE' then return null; end if;
    if (o ->> 'role') is distinct from (n ->> 'role') then
      v_action := 'role'; v_summary := format('Changed @%s from %s to %s', coalesce(n ->> 'username', '?'), o ->> 'role', n ->> 'role');
    elsif (o ->> 'username') is distinct from (n ->> 'username') then
      v_action := 'username'; v_summary := format('Username @%s became @%s', coalesce(o ->> 'username', '?'), coalesce(n ->> 'username', '?'));
    else
      return null;  -- other profile changes (such as leaderboard visibility) are not logged
    end if;
  elsif tg_table_name = 'audit_flags' then
    v_area := 'flags';
    if tg_op = 'DELETE' then v_action := 'removed'; v_summary := format('Removed a flag on rating %s', r ->> 'audit_id');
    elsif tg_op = 'UPDATE' and (o ->> 'status') is distinct from (n ->> 'status') then
      v_action := 'closed'; v_summary := format('Flag on rating %s marked %s', r ->> 'audit_id', n ->> 'status');
    else return null; end if;
  elsif tg_table_name = 'neighbourhood_suggestions' then
    v_area := 'names';
    if tg_op = 'DELETE' then v_action := 'removed'; v_summary := format('Removed the neighbourhood suggestion "%s"', r ->> 'name');
    elsif tg_op = 'UPDATE' and (o ->> 'status') is distinct from (n ->> 'status') then
      v_action := case when n ->> 'status' = 'approved' then 'approved' when n ->> 'status' = 'rejected' then 'rejected' else 'changed' end;
      v_summary := format('Neighbourhood name "%s" %s', r ->> 'name', n ->> 'status');
    elsif tg_op = 'UPDATE' then v_action := 'changed'; v_summary := format('Changed the neighbourhood suggestion "%s"', r ->> 'name');
    else return null; end if;
  elsif tg_table_name = 'road_overlap_decisions' then
    if tg_op <> 'INSERT' then return null; end if;
    v_area := 'roads'; v_action := 'kept_apart'; v_summary := format('Kept roads #%s and #%s as separate roads', r ->> 'road_a', r ->> 'road_b');
  elsif tg_table_name = 'junction_pair_decisions' then
    if tg_op <> 'INSERT' then return null; end if;
    v_area := 'roads'; v_action := 'kept_apart'; v_summary := format('Kept junctions #%s and #%s as separate junctions', r ->> 'junction_a', r ->> 'junction_b');
  elsif tg_table_name = 'feed_posts' then
    v_area := 'feed';
    if tg_op = 'DELETE' then
      if who is not distinct from (o ->> 'user_id')::uuid then return null; end if;  -- people deleting their own posts are not logged
      v_action := 'deleted'; v_summary := format('Deleted a feed post by @%s: "%s"', coalesce(r ->> 'username', '?'), left(r ->> 'body', 80));
    elsif tg_op = 'UPDATE' and (o ->> 'hidden') is distinct from (n ->> 'hidden') then
      v_action := case when (n ->> 'hidden')::boolean then 'hidden' else 'shown' end;
      v_summary := format('%s a feed post by @%s: "%s"', case when v_action = 'hidden' then 'Hid' else 'Showed again' end, coalesce(r ->> 'username', '?'), left(r ->> 'body', 80));
    else return null; end if;
  elsif tg_table_name = 'feed_mutes' then
    v_area := 'feed';
    v_action := case when tg_op = 'INSERT' then 'muted' else 'unmuted' end;
    select username into label from public.profiles where id = (r ->> 'user_id')::uuid;
    v_summary := format('%s @%s in the feed', case when tg_op = 'INSERT' then 'Muted' else 'Unmuted' end, coalesce(label, '?'));
  elsif tg_table_name = 'sponsor_ads' then
    v_area := 'sponsors';
    v_action := case tg_op when 'INSERT' then 'added' when 'DELETE' then 'removed' else 'changed' end;
    v_summary := format('%s the sponsor banner "%s"%s', case tg_op when 'INSERT' then 'Added' when 'DELETE' then 'Removed' else 'Changed' end, r ->> 'name',
      case when tg_op = 'UPDATE' and (o ->> 'active') is distinct from (n ->> 'active') then case when (n ->> 'active')::boolean then ' (turned on)' else ' (turned off)' end else '' end);
  else
    return null;
  end if;

  insert into public.admin_activity (actor, actor_name, actor_role, area, action, target_table, target_id, summary, details)
  values (who, who_name, who_role, v_area, v_action, tg_table_name, v_id, v_summary,
          case when tg_op = 'UPDATE' then jsonb_build_object('changed', to_jsonb(changed)) when tg_op = 'DELETE' then jsonb_build_object('deleted', o - 'audit_json') else null end);
  return null;
end;
$$;

-- Attach the log to each table that exists
do $$
declare t text; ops text;
begin
  foreach t in array array['road_audits', 'junction_audits', 'profiles', 'audit_flags', 'neighbourhood_suggestions',
                           'road_overlap_decisions', 'junction_pair_decisions', 'feed_posts', 'feed_mutes', 'sponsor_ads'] loop
    if to_regclass('public.' || t) is not null then
      ops := case
        when t in ('road_overlap_decisions', 'junction_pair_decisions') then 'insert'
        when t in ('feed_mutes', 'sponsor_ads') then 'insert or update or delete'
        else 'update or delete' end;
      execute format('drop trigger if exists sow_log_activity on public.%I', t);
      execute format('create trigger sow_log_activity after %s on public.%I for each row execute function public.sow_log_activity()', ops, t);
    end if;
  end loop;
end;
$$;


-- ---------- Moderators in Admin tools ----------
-- Moderators also use Overlapping roads, Neighbourhood names and the Feed tab (including muting).
-- Sponsors, People and roles, and the Activity log stay with admins. Tables that do not exist
-- yet are skipped; run this file again after adding them.
do $$
begin
  if to_regclass('public.road_overlap_decisions') is not null then
    execute 'drop policy if exists "overlaps: admins read" on public.road_overlap_decisions';
    execute 'drop policy if exists "overlaps: admins insert" on public.road_overlap_decisions';
    execute 'drop policy if exists "overlaps: staff read" on public.road_overlap_decisions';
    execute 'drop policy if exists "overlaps: staff insert" on public.road_overlap_decisions';
    execute 'create policy "overlaps: staff read" on public.road_overlap_decisions for select to authenticated using (public.is_moderator())';
    execute 'create policy "overlaps: staff insert" on public.road_overlap_decisions for insert to authenticated with check (public.is_moderator())';
  end if;
  if to_regclass('public.neighbourhood_suggestions') is not null then
    execute 'drop policy if exists "nb suggestions: read" on public.neighbourhood_suggestions';
    execute 'create policy "nb suggestions: read" on public.neighbourhood_suggestions for select to anon, authenticated using (status in (''approved'', ''merged'') or public.is_moderator() or (suggested_by is not null and suggested_by = auth.uid()))';
    execute 'drop policy if exists "nb suggestions: admins update" on public.neighbourhood_suggestions';
    execute 'drop policy if exists "nb suggestions: staff update" on public.neighbourhood_suggestions';
    execute 'create policy "nb suggestions: staff update" on public.neighbourhood_suggestions for update to authenticated using (public.is_moderator()) with check (public.is_moderator())';
    execute 'drop policy if exists "nb suggestions: admins delete" on public.neighbourhood_suggestions';
    execute 'drop policy if exists "nb suggestions: staff delete" on public.neighbourhood_suggestions';
    execute 'create policy "nb suggestions: staff delete" on public.neighbourhood_suggestions for delete to authenticated using (public.is_moderator())';
  end if;
  if to_regclass('public.feed_mutes') is not null then
    execute 'drop policy if exists "feed mutes: admins add" on public.feed_mutes';
    execute 'drop policy if exists "feed mutes: admins remove" on public.feed_mutes';
    execute 'drop policy if exists "feed mutes: staff add" on public.feed_mutes';
    execute 'drop policy if exists "feed mutes: staff remove" on public.feed_mutes';
    execute 'create policy "feed mutes: staff add" on public.feed_mutes for insert to authenticated with check (public.is_moderator())';
    execute 'create policy "feed mutes: staff remove" on public.feed_mutes for delete to authenticated using (public.is_moderator())';
  end if;
end;
$$;
