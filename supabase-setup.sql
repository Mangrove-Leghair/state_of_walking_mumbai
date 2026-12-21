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
