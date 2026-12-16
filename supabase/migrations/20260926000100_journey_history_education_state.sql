-- V1 journey lifecycle and product-education state.
-- Journey mileage is the planned route distance of verified completed journeys;
-- it is not GPS/odometer-measured distance and no movement trace is retained.

CREATE TABLE public.journey_history (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('planner', 'surprise', 'community')),
  generated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  saved_at timestamptz,
  mood text NOT NULL CHECK (char_length(mood) <= 200),
  theme text NOT NULL CHECK (char_length(theme) <= 200),
  requested_extra_minutes integer CHECK (requested_extra_minutes BETWEEN 0 AND 240),
  requested_drive_minutes integer CHECK (requested_drive_minutes BETWEEN 1 AND 720),
  planned_distance_m integer NOT NULL CHECK (planned_distance_m >= 0),
  planned_duration_s integer NOT NULL CHECK (planned_duration_s >= 0),
  measured_extra_seconds integer NOT NULL CHECK (measured_extra_seconds >= 0),
  destination_place_id text CHECK (
    destination_place_id IS NULL OR char_length(destination_place_id) BETWEEN 1 AND 512
  ),
  destination_region_code text CHECK (
    destination_region_code IS NULL OR destination_region_code ~ '^[A-Za-z0-9._-]{1,64}$'
  ),
  discovery_count_presented integer NOT NULL CHECK (discovery_count_presented >= 0),
  discovery_count_encountered integer CHECK (
    discovery_count_encountered BETWEEN 0 AND discovery_count_presented
  ),
  community_source_route_id uuid REFERENCES public.routes(id) ON DELETE SET NULL,
  UNIQUE (id, user_id),
  CHECK (
    (mode = 'planner' AND requested_extra_minutes IS NOT NULL
      AND requested_drive_minutes IS NULL AND destination_place_id IS NULL
      AND community_source_route_id IS NULL)
    OR
    (mode = 'surprise' AND requested_extra_minutes IS NULL
      AND requested_drive_minutes IS NOT NULL AND destination_place_id IS NOT NULL
      AND community_source_route_id IS NULL)
    OR
    (mode = 'community' AND requested_extra_minutes IS NULL
      AND requested_drive_minutes IS NULL AND destination_place_id IS NULL
      AND community_source_route_id IS NOT NULL)
  )
);

CREATE INDEX journey_history_owner_generated_idx
  ON public.journey_history(user_id, generated_at DESC);
CREATE INDEX journey_history_owner_completed_idx
  ON public.journey_history(user_id, completed_at DESC)
  WHERE completed_at IS NOT NULL;
CREATE INDEX journey_history_surprise_novelty_idx
  ON public.journey_history(user_id, destination_place_id, generated_at DESC)
  WHERE mode = 'surprise' AND destination_place_id IS NOT NULL;

ALTER TABLE public.journey_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.journey_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.journey_history TO authenticated;
GRANT ALL ON public.journey_history TO service_role;

CREATE POLICY "Owners read their journey history"
  ON public.journey_history FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- Only trusted server code may call this function. It supplies the identity
-- already verified by authentication middleware; clients cannot execute it.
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
  p_community_source_route_id uuid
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
    discovery_count_presented, discovery_count_encountered, community_source_route_id
  ) VALUES (
    p_id, p_user_id, p_mode, p_mood, p_theme, p_requested_extra_minutes,
    p_requested_drive_minutes, p_planned_distance_m, p_planned_duration_s,
    p_measured_extra_seconds, p_destination_place_id, p_destination_region_code,
    p_discovery_count_presented, p_discovery_count_encountered, p_community_source_route_id
  ) ON CONFLICT (id) DO NOTHING;

  SELECT * INTO result FROM public.journey_history
    WHERE id = p_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOURNEY_OWNERSHIP_MISMATCH'; END IF;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_journey_history(
  p_id uuid,
  p_user_id uuid,
  p_transition text,
  p_discovery_count_encountered integer DEFAULT NULL,
  p_planned_distance_m integer DEFAULT NULL,
  p_planned_duration_s integer DEFAULT NULL,
  p_measured_extra_seconds integer DEFAULT NULL,
  p_discovery_count_presented integer DEFAULT NULL
) RETURNS public.journey_history
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  result public.journey_history;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'JOURNEY_AUTH_REQUIRED'; END IF;
  IF p_transition NOT IN ('started', 'completed', 'saved') THEN
    RAISE EXCEPTION 'JOURNEY_TRANSITION_INVALID';
  END IF;

  IF p_transition = 'started' THEN
    UPDATE public.journey_history
      SET started_at = COALESCE(started_at, now()),
          planned_distance_m = COALESCE(p_planned_distance_m, planned_distance_m),
          planned_duration_s = COALESCE(p_planned_duration_s, planned_duration_s),
          measured_extra_seconds = COALESCE(p_measured_extra_seconds, measured_extra_seconds),
          discovery_count_presented = COALESCE(
            p_discovery_count_presented, discovery_count_presented
          )
      WHERE id = p_id AND user_id = p_user_id
      RETURNING * INTO result;
  ELSIF p_transition = 'completed' THEN
    UPDATE public.journey_history
      SET completed_at = COALESCE(completed_at, now()),
          discovery_count_encountered = COALESCE(
            discovery_count_encountered, p_discovery_count_encountered
          )
      WHERE id = p_id AND user_id = p_user_id AND started_at IS NOT NULL
      RETURNING * INTO result;
  ELSE
    UPDATE public.journey_history
      SET saved_at = COALESCE(saved_at, now())
      WHERE id = p_id AND user_id = p_user_id
      RETURNING * INTO result;
  END IF;

  IF NOT FOUND THEN RAISE EXCEPTION 'JOURNEY_TRANSITION_DENIED'; END IF;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_generated_journey(
  uuid,uuid,text,text,text,integer,integer,integer,integer,integer,text,text,integer,integer,uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_generated_journey(
  uuid,uuid,text,text,text,integer,integer,integer,integer,integer,text,text,integer,integer,uuid
) TO service_role;
REVOKE EXECUTE ON FUNCTION public.transition_journey_history(
  uuid,uuid,text,integer,integer,integer,integer,integer
)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_journey_history(
  uuid,uuid,text,integer,integer,integer,integer,integer
)
  TO service_role;

CREATE TABLE public.product_education_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tour_version integer NOT NULL DEFAULT 0 CHECK (tour_version >= 0),
  tour_outcome text CHECK (tour_outcome IN ('completed', 'skipped')),
  tour_outcome_at timestamptz,
  completed_hints jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(completed_hints) = 'array'
    AND jsonb_array_length(completed_hints) <= 32
    AND pg_column_size(completed_hints) <= 4096
    AND NOT jsonb_path_exists(completed_hints, '$[*] ? (@.type() != "string")')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((tour_outcome IS NULL) = (tour_outcome_at IS NULL))
);

ALTER TABLE public.product_education_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_education_state FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.product_education_state TO authenticated;
GRANT ALL ON public.product_education_state TO service_role;

CREATE POLICY "Permanent owners read education state"
  ON public.product_education_state FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );
CREATE POLICY "Permanent owners create education state"
  ON public.product_education_state FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );
CREATE POLICY "Permanent owners update education state"
  ON public.product_education_state FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  ) WITH CHECK (
    auth.uid() = user_id
    AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );

CREATE TRIGGER update_product_education_state_updated_at
  BEFORE UPDATE ON public.product_education_state
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

COMMENT ON TABLE public.journey_history IS
  'Owner-only lifecycle metadata. No continuous GPS, road trace, or route polyline is stored.';
COMMENT ON COLUMN public.journey_history.planned_distance_m IS
  'Planned route distance; when completed_at is set this supports completed planned-route mileage, not odometer mileage.';
COMMENT ON COLUMN public.journey_history.discovery_count_encountered IS
  'Null until navigation can prove individual route positions were passed; completion alone must not populate it.';
COMMENT ON TABLE public.product_education_state IS
  'Permanent-account tour and hint state. Guest state remains local and can be merged on conversion later.';
