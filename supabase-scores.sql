-- Mumbai State of Walking: a column for every rating score and every part score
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
