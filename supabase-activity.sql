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
