-- Mumbai State of Walking: refuse abusive words in typed text, in the database itself
-- ---------------------------------------------------------------------------
-- The site already checks names and notes before saving. This adds the same check in Supabase,
-- so text sent around the site (straight to the API) is refused too. Safe to run more than once.
-- Run it in Supabase: SQL Editor > New query > paste > Run.
--
-- Checked: road and junction names, area, start/stop names, reviewer name, notes (street and
-- junction ratings), usernames, and flag notes. Short words only match a whole word, so names
-- such as Shitladevi or Gandhi Nagar are not caught.

create or replace function public.sow_has_profanity(t text) returns boolean
language sql immutable as $$
  select t is not null and (
    lower(t) ~ '\m(fuck|fuk|motherfuck|bitch|bastard|asshole|arsehole|bullshit|dickhead|slut|whore|wanker|pussy|nigger|nigga|faggot|retard|chutiya|chutia|chootiya|chutiye|madarchod|maderchod|madharchod|bhenchod|behenchod|bhanchod|benchod|bhosdi|bhosadi|bhosda|gandu|gaandu|lavda|lawda|lauda|lodu|harami|haramkhor|haramzade|haraamzaade|bhadwa|bhadva|bhadve|bhadwe|zavadya|zhavadya|jhavadya|zavnya|zhavnya|aighala|aaighala|aaizhavadya|lavdya|gandit|chinal)'
    or lower(t) ~ '\m(ass|arse|shit|shitty|cunt|twat|dick|cock|prick|piss|tits|randi|raand|gand|gaand|lund|loda|chut|choot|jhant|tatti|kutiya|kamina|kamine|bsdk|bkl|mkc|tmkc|bc|mc)\M'
    or t ~ '(चूतिया|चुतिया|चुतिये|मादरचोद|भेनचोद|बहनचोद|बेहनचोद|भोसडी|भोसड़ी|भोसडा|गांडू|गाँडू|हरामखोर|हरामजादे|हरामज़ादे|हरामी|रंडी|झवाड्या|झवन्या|आईघाला|लवड्या|भडवा|भड़वा|भडवे|भिकारचोट|भिकारचोद|चिनाल|लौड़ा|लौडा|लवडा)'
  )
$$;

-- All the typed text in a rating's audit_json, as one string
create or replace function public.sow_typed_text(j jsonb) returns text
language sql immutable as $$
  select concat_ws(' ',
    j ->> 'roadName', j ->> 'locality', j ->> 'startName', j ->> 'stopName', j ->> 'reviewerName',
    j ->> 'stretchNotes', j ->> 'junctionName',
    (select string_agg(value, ' ') from jsonb_each_text(case when jsonb_typeof(j -> 'notes') = 'object' then j -> 'notes' else '{}'::jsonb end)),
    j #>> '{monsoon,note}', j #>> '{monsoon,notes}')
$$;

create or replace function public.sow_refuse_profanity() returns trigger
language plpgsql as $$
declare txt text;
begin
  if tg_table_name in ('road_audits', 'junction_audits') then
    txt := public.sow_typed_text(new.audit_json);
  elsif tg_table_name = 'profiles' then
    txt := concat_ws(' ', new.username, new.display_name);
  elsif tg_table_name = 'audit_flags' then
    txt := new.note;
  end if;
  if public.sow_has_profanity(txt) then
    raise exception 'Please remove offensive language before saving.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists sow_refuse_profanity on public.road_audits;
create trigger sow_refuse_profanity before insert or update on public.road_audits
  for each row execute function public.sow_refuse_profanity();
drop trigger if exists sow_refuse_profanity on public.junction_audits;
create trigger sow_refuse_profanity before insert or update on public.junction_audits
  for each row execute function public.sow_refuse_profanity();
drop trigger if exists sow_refuse_profanity on public.profiles;
create trigger sow_refuse_profanity before insert or update of username, display_name on public.profiles
  for each row execute function public.sow_refuse_profanity();
drop trigger if exists sow_refuse_profanity on public.audit_flags;
create trigger sow_refuse_profanity before insert or update of note on public.audit_flags
  for each row execute function public.sow_refuse_profanity();

-- Check: existing ratings that would now be refused (to clean up by hand; nothing is changed)
select 'road' as kind, id, public.sow_typed_text(audit_json) as text from public.road_audits where public.sow_has_profanity(public.sow_typed_text(audit_json))
union all
select 'junction', id, public.sow_typed_text(audit_json) from public.junction_audits where public.sow_has_profanity(public.sow_typed_text(audit_json));
