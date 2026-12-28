-- Mumbai State of Walking: the walking feed (short posts on the leaderboard page)
-- ---------------------------------------------------------------------------
-- Signed-in people can post up to 300 characters, optionally about a road or junction
-- they rated. Others can like, thank, say "Same here", reply and report. Admins and
-- moderators can hide posts; admins can mute people. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.
--
-- Rules the database itself enforces (not just the page):
--   * only signed-in people post, always as themselves
--   * 1 to 300 characters, no links, no offensive words (uses supabase-moderation.sql's list)
--   * at most 5 posts and 20 replies an hour per person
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

-- ---------- Likes, thanks and replies (added in v1.35) ----------
-- A reply is a post with a parent, so the same checks, reports, hiding and muting apply to it.
alter table public.feed_posts add column if not exists parent_id bigint references public.feed_posts (id) on delete cascade;
create index if not exists feed_posts_parent_idx on public.feed_posts (parent_id) where parent_id is not null;

-- One person can give a post each kind of reaction once. Older reactions stay as "Same here".
alter table public.feed_reactions add column if not exists kind text not null default 'same';
alter table public.feed_reactions drop constraint if exists feed_reactions_kind_check;
alter table public.feed_reactions add constraint feed_reactions_kind_check check (kind in ('same', 'like', 'thanks'));
alter table public.feed_reactions drop constraint if exists feed_reactions_pkey;
alter table public.feed_reactions add constraint feed_reactions_pkey primary key (post_id, user_id, kind);

-- Reactions to the automatic updates (ratings and milestones), which are not rows in feed_posts
create table if not exists public.feed_item_reactions (
  item_key text not null check (item_key ~ '^(rating|milestone):[A-Za-z0-9:_-]{1,90}$'),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'like' check (kind in ('like', 'thanks')),
  created_at timestamptz not null default now(),
  primary key (item_key, user_id, kind)
);
create index if not exists feed_item_reactions_created_idx on public.feed_item_reactions (created_at desc);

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
  -- Replies are one level deep, only to a post that is showing, and carry no place of their own
  if new.parent_id is not null then
    if not exists (select 1 from public.feed_posts where id = new.parent_id and parent_id is null and not hidden) then
      raise exception 'That post can no longer be replied to.';
    end if;
    new.place_kind := null; new.place_id := null; new.place_name := null;
    select count(*) into recent from public.feed_posts
      where user_id = auth.uid() and parent_id is not null and created_at > now() - interval '1 hour';
    if recent >= 20 then
      raise exception 'You have replied 20 times in the last hour. Please wait a little.';
    end if;
    return new;
  end if;
  select count(*) into recent from public.feed_posts
    where user_id = auth.uid() and parent_id is null and created_at > now() - interval '1 hour';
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
  new.created_at := old.created_at; new.parent_id := old.parent_id;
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
alter table public.feed_item_reactions enable row level security;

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

drop policy if exists "feed item reactions: read" on public.feed_item_reactions;
create policy "feed item reactions: read" on public.feed_item_reactions for select using (true);
drop policy if exists "feed item reactions: add own" on public.feed_item_reactions;
create policy "feed item reactions: add own" on public.feed_item_reactions for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "feed item reactions: remove own" on public.feed_item_reactions;
create policy "feed item reactions: remove own" on public.feed_item_reactions for delete to authenticated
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

grant select on public.feed_posts, public.feed_reactions, public.feed_item_reactions to anon, authenticated;
grant insert, delete on public.feed_posts to authenticated;
grant update (hidden) on public.feed_posts to authenticated;
grant insert, delete on public.feed_reactions to authenticated;
grant insert, delete on public.feed_item_reactions to authenticated;
grant select, insert on public.feed_reports to authenticated;
grant update (status) on public.feed_reports to authenticated;
grant select, insert, delete on public.feed_mutes to authenticated;
