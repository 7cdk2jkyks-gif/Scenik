-- LOCAL ONLY: requires separately approved migration before deploying dependent code.
ALTER TABLE public.journey_history
  ADD COLUMN completed_scenic_score integer CHECK (completed_scenic_score BETWEEN 0 AND 100),
  ADD COLUMN measured_navigation_seconds integer CHECK (measured_navigation_seconds >= 0);

-- Preserve the existing transition/RLS/owner rules; completion and metrics are atomic.
CREATE FUNCTION public.complete_journey_memory(
  p_id uuid, p_user_id uuid,
  p_discovery_count_encountered integer DEFAULT NULL,
  p_completed_scenic_score integer DEFAULT NULL,
  p_measured_navigation_seconds integer DEFAULT NULL
) RETURNS public.journey_history
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  result public.journey_history;
  first_completion boolean;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'JOURNEY_AUTH_REQUIRED'; END IF;
  SELECT completed_at IS NULL INTO first_completion
    FROM public.journey_history
    WHERE id = p_id AND user_id = p_user_id AND started_at IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOURNEY_TRANSITION_DENIED'; END IF;
  SELECT * INTO result FROM public.transition_journey_history(
    p_id, p_user_id, 'completed', p_discovery_count_encountered
  );
  IF first_completion THEN
    UPDATE public.journey_history
      SET completed_scenic_score = p_completed_scenic_score,
          measured_navigation_seconds = p_measured_navigation_seconds
      WHERE id = p_id AND user_id = p_user_id
      RETURNING * INTO result;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_journey_memory(uuid,uuid,integer,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_journey_memory(uuid,uuid,integer,integer,integer)
  TO service_role;
