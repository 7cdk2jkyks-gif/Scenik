CREATE TABLE IF NOT EXISTS public.abuse_operation_buckets (
  signal_hash text NOT NULL CHECK (signal_hash ~ '^[0-9a-f]{64}$'),
  operation text NOT NULL,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count >= 0),
  PRIMARY KEY (signal_hash, operation, window_started_at)
);

CREATE INDEX IF NOT EXISTS abuse_operation_buckets_retention_idx
  ON public.abuse_operation_buckets (window_started_at);

ALTER TABLE public.abuse_operation_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.abuse_operation_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.abuse_operation_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.consume_abuse_operation(
  p_signal_hash text,
  p_operation text,
  p_limit integer,
  p_window_seconds integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE bucket timestamptz; next_count integer;
BEGIN
  IF p_signal_hash !~ '^[0-9a-f]{64}$'
     OR p_operation NOT IN (
       'community_read','public_metadata','comment_write','saved_search_write','road_report_write',
       'copy_route_write','reaction_write','account_write','native_google_exchange','native_google_replay'
     )
     OR p_limit < 1 OR p_limit > 1000
     OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RETURN false;
  END IF;
  bucket := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds);
  INSERT INTO public.abuse_operation_buckets(signal_hash, operation, window_started_at, request_count)
    VALUES (p_signal_hash, p_operation, bucket, 1)
    ON CONFLICT (signal_hash, operation, window_started_at) DO UPDATE
      SET request_count = public.abuse_operation_buckets.request_count + 1
    RETURNING request_count INTO next_count;
  DELETE FROM public.abuse_operation_buckets
    WHERE ctid IN (
      SELECT ctid FROM public.abuse_operation_buckets
      WHERE window_started_at < bucket - interval '2 days'
      ORDER BY window_started_at LIMIT 200
    );
  RETURN next_count <= p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_owned_row_ceiling()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE row_limit integer; existing_count integer;
BEGIN
  row_limit := CASE TG_TABLE_NAME
    WHEN 'saved_searches' THEN 50
    WHEN 'road_reports' THEN 100
    WHEN 'route_comments' THEN 500
    WHEN 'routes' THEN 100
    ELSE 0
  END;
  IF row_limit = 0 OR NEW.user_id IS NULL THEN RAISE EXCEPTION 'ROW_LIMIT_UNAVAILABLE'; END IF;
  IF TG_TABLE_NAME = 'routes' AND NEW.copy_source_route_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(TG_TABLE_NAME || ':' || NEW.user_id::text, 0));
  IF TG_TABLE_NAME = 'routes' THEN
    IF EXISTS (
      SELECT 1 FROM public.routes
      WHERE user_id = NEW.user_id AND copy_source_route_id = NEW.copy_source_route_id
    ) THEN RAISE EXCEPTION 'DUPLICATE_CONTENT'; END IF;
    SELECT count(*) INTO existing_count FROM public.routes
      WHERE user_id = NEW.user_id AND copy_source_route_id IS NOT NULL;
  ELSE
    EXECUTE format('SELECT count(*) FROM public.%I WHERE user_id = $1', TG_TABLE_NAME)
      INTO existing_count USING NEW.user_id;
  END IF;
  IF existing_count >= row_limit THEN RAISE EXCEPTION 'ROW_LIMIT_REACHED'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS saved_searches_owned_row_ceiling ON public.saved_searches;
CREATE TRIGGER saved_searches_owned_row_ceiling BEFORE INSERT ON public.saved_searches
  FOR EACH ROW EXECUTE FUNCTION public.enforce_owned_row_ceiling();
DROP TRIGGER IF EXISTS road_reports_owned_row_ceiling ON public.road_reports;
CREATE TRIGGER road_reports_owned_row_ceiling BEFORE INSERT ON public.road_reports
  FOR EACH ROW EXECUTE FUNCTION public.enforce_owned_row_ceiling();
DROP TRIGGER IF EXISTS route_comments_owned_row_ceiling ON public.route_comments;
CREATE TRIGGER route_comments_owned_row_ceiling BEFORE INSERT ON public.route_comments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_owned_row_ceiling();

ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS copy_source_route_id uuid;
CREATE INDEX IF NOT EXISTS routes_owner_copy_source_idx
  ON public.routes(user_id, copy_source_route_id) WHERE copy_source_route_id IS NOT NULL;
DROP TRIGGER IF EXISTS routes_owned_copy_ceiling ON public.routes;
CREATE TRIGGER routes_owned_copy_ceiling BEFORE INSERT ON public.routes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_owned_row_ceiling();

REVOKE EXECUTE ON FUNCTION public.consume_abuse_operation(text,text,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_abuse_operation(text,text,integer,integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.enforce_owned_row_ceiling() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_owned_row_ceiling() TO service_role;
