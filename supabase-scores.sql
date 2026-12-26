-- Mumbai State of Walking: a column for every rating score and every part score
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
      then array(select jsonb_array_elements_text(a.audit_json -> 'accessChecked')) end);

-- Check: how many ratings now have each score
select count(*) as ratings,
  count(score_footpath) as footpath, count(score_clear_path) as clear_path, count(score_level) as level,
  count(score_crossing) as crossing, count(crossing_along) as crossing_along,
  count(shade_cover) as shade_cover, count(access_wheels) as access_wheels
from public.road_audits;
