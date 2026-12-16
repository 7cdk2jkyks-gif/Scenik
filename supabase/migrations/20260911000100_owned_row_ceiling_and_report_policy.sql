-- Preserve the validated historical migrations. Only route records contain
-- copy_source_route_id, so their copy checks belong in a separate trigger.
CREATE OR REPLACE FUNCTION public.enforce_owned_row_ceiling()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE row_limit integer; existing_count integer;
BEGIN
  row_limit := CASE TG_TABLE_NAME
    WHEN 'saved_searches' THEN 50
    WHEN 'road_reports' THEN 100
    WHEN 'route_comments' THEN 500
    ELSE 0
  END;
  IF row_limit = 0 OR NEW.user_id IS NULL THEN RAISE EXCEPTION 'ROW_LIMIT_UNAVAILABLE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(TG_TABLE_NAME || ':' || NEW.user_id::text, 0));
  CASE TG_TABLE_NAME
    WHEN 'saved_searches' THEN
      SELECT count(*) INTO existing_count FROM public.saved_searches WHERE user_id = NEW.user_id;
    WHEN 'road_reports' THEN
      SELECT count(*) INTO existing_count FROM public.road_reports WHERE user_id = NEW.user_id;
    WHEN 'route_comments' THEN
      SELECT count(*) INTO existing_count FROM public.route_comments WHERE user_id = NEW.user_id;
  END CASE;
  IF existing_count >= row_limit THEN RAISE EXCEPTION 'ROW_LIMIT_REACHED'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_owned_route_copy_ceiling()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE existing_count integer;
BEGIN
  IF NEW.user_id IS NULL THEN RAISE EXCEPTION 'ROW_LIMIT_UNAVAILABLE'; END IF;
  IF NEW.copy_source_route_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('routes:' || NEW.user_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.routes
    WHERE user_id = NEW.user_id AND copy_source_route_id = NEW.copy_source_route_id
  ) THEN RAISE EXCEPTION 'DUPLICATE_CONTENT'; END IF;
  SELECT count(*) INTO existing_count FROM public.routes
    WHERE user_id = NEW.user_id AND copy_source_route_id IS NOT NULL;
  IF existing_count >= 100 THEN RAISE EXCEPTION 'ROW_LIMIT_REACHED'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS routes_owned_copy_ceiling ON public.routes;
CREATE TRIGGER routes_owned_copy_ceiling BEFORE INSERT ON public.routes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_owned_route_copy_ceiling();

REVOKE EXECUTE ON FUNCTION public.enforce_owned_row_ceiling() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_owned_route_copy_ceiling() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_owned_row_ceiling() TO service_role;
GRANT EXECUTE ON FUNCTION public.enforce_owned_route_copy_ceiling() TO service_role;

DROP POLICY IF EXISTS "Users insert own reports" ON public.road_reports;
CREATE POLICY "Users insert own reports" ON public.road_reports
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = user_id
    AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );
