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
