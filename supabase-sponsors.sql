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
