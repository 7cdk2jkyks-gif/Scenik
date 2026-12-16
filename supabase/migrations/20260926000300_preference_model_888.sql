-- Additive preference representation; earlier history migrations are already applied.
ALTER TABLE public.journey_preferences ADD COLUMN preferred_discover text, ADD COLUMN food_subtype text;
ALTER TABLE public.journey_history ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.journey_history ADD CONSTRAINT journey_history_preferences_object CHECK (jsonb_typeof(preferences)='object');
DROP FUNCTION public.record_generated_journey(uuid,uuid,text,text,text,integer,integer,integer,integer,integer,text,text,integer,integer,uuid);
CREATE OR REPLACE FUNCTION public.record_generated_journey(
  p_id uuid,
  p_user_id uuid,
  p_mode text,
  p_mood text,
  p_theme text,
  p_requested_extra_minutes integer,
  p_requested_drive_minutes integer,
  p_planned_distance_m integer,
  p_planned_duration_s integer,
  p_measured_extra_seconds integer,
  p_destination_place_id text,
  p_destination_region_code text,
  p_discovery_count_presented integer,
  p_discovery_count_encountered integer,
  p_community_source_route_id uuid,
  p_preferences jsonb DEFAULT '{}'::jsonb
) RETURNS public.journey_history
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  result public.journey_history;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'JOURNEY_AUTH_REQUIRED'; END IF;

  INSERT INTO public.journey_history (
    id, user_id, mode, mood, theme, requested_extra_minutes,
    requested_drive_minutes, planned_distance_m, planned_duration_s,
    measured_extra_seconds, destination_place_id, destination_region_code,
    discovery_count_presented, discovery_count_encountered, community_source_route_id, preferences
  ) VALUES (
    p_id, p_user_id, p_mode, p_mood, p_theme, p_requested_extra_minutes,
    p_requested_drive_minutes, p_planned_distance_m, p_planned_duration_s,
    p_measured_extra_seconds, p_destination_place_id, p_destination_region_code,
    p_discovery_count_presented, p_discovery_count_encountered, p_community_source_route_id, p_preferences
  ) ON CONFLICT (id) DO NOTHING;

  SELECT * INTO result FROM public.journey_history
    WHERE id = p_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOURNEY_OWNERSHIP_MISMATCH'; END IF;
  RETURN result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_generated_journey(uuid,uuid,text,text,text,integer,integer,integer,integer,integer,text,text,integer,integer,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_generated_journey(uuid,uuid,text,text,text,integer,integer,integer,integer,integer,text,text,integer,integer,uuid,jsonb) TO service_role;

ALTER TABLE public.saved_searches ADD COLUMN discover text, ADD COLUMN food_subtype text;

ALTER TABLE public.journey_preferences
  ADD CONSTRAINT journey_preferences_discover_canonical CHECK (preferred_discover IS NULL OR preferred_discover IN ('Food & drink','Wildlife','Waterfalls','Viewpoints','Dog friendly','Castles & ruins','Arts & culture','Stargazing')),
  ADD CONSTRAINT journey_preferences_food_subtype_canonical CHECK (food_subtype IS NULL OR (preferred_discover IS NOT NULL AND preferred_discover = 'Food & drink' AND food_subtype IN ('You choose','Coffee & cake','Country pub','Somewhere to eat','Local food')));

ALTER TABLE public.saved_searches
  ADD CONSTRAINT saved_searches_discover_canonical CHECK (discover IS NULL OR discover IN ('Food & drink','Wildlife','Waterfalls','Viewpoints','Dog friendly','Castles & ruins','Arts & culture','Stargazing')),
  ADD CONSTRAINT saved_searches_food_subtype_canonical CHECK (food_subtype IS NULL OR (discover IS NOT NULL AND discover = 'Food & drink' AND food_subtype IN ('You choose','Coffee & cake','Country pub','Somewhere to eat','Local food')));
