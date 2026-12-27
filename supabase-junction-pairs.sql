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
