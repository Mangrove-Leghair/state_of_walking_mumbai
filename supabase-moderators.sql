-- Mumbai State of Walking: switch on the moderator role
-- ---------------------------------------------------------------------------
-- Run this if making someone a moderator says "Role must be contributor or admin".
-- It is section 7 (Moderators) of supabase-setup.sql on its own. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.
--
-- Moderators can edit any street or junction rating and use every Admin tools tab except
-- Sponsors, People and roles, and Activity: Manage ratings, Flags, Overlapping roads, Nearby
-- junctions, Neighbourhood names and Feed. They cannot delete ratings one by one or change roles.

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
grant execute on function public.is_admin() to anon, authenticated;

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
