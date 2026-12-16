CREATE TABLE IF NOT EXISTS public.expensive_operation_buckets (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation text NOT NULL,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count >= 0),
  PRIMARY KEY (user_id, operation, window_started_at)
);
CREATE INDEX IF NOT EXISTS expensive_operation_buckets_retention_idx
  ON public.expensive_operation_buckets (window_started_at);

ALTER TABLE public.expensive_operation_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expensive_operation_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.expensive_operation_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_route_generation(
  p_user_id uuid,
  p_limit integer,
  p_exempt boolean DEFAULT false
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE used integer;
BEGIN
  IF p_user_id IS NULL OR p_limit < 1 THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  SELECT count(*) INTO used FROM public.route_generations
    WHERE user_id = p_user_id AND created_at >= date_trunc('month', now());
  IF NOT p_exempt AND used >= p_limit THEN RETURN false; END IF;
  INSERT INTO public.route_generations(user_id) VALUES (p_user_id);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_expensive_operation(
  p_user_id uuid,
  p_operation text,
  p_limit integer,
  p_window_seconds integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE bucket timestamptz; next_count integer;
BEGIN
  IF p_user_id IS NULL OR p_operation NOT IN ('route_generation','reverse_geocode','speed_limit','paddle_restore')
     OR p_limit < 1 OR p_window_seconds < 1 THEN RETURN false; END IF;
  bucket := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds);
  INSERT INTO public.expensive_operation_buckets(user_id, operation, window_started_at, request_count)
    VALUES (p_user_id, p_operation, bucket, 1)
    ON CONFLICT (user_id, operation, window_started_at) DO UPDATE
      SET request_count = public.expensive_operation_buckets.request_count + 1
    RETURNING request_count INTO next_count;
  -- Opportunistically retain only recent closed buckets. The active bucket is
  -- never eligible, and concurrent enforcement remains atomic via the upsert.
  DELETE FROM public.expensive_operation_buckets
    WHERE ctid IN (
      SELECT ctid FROM public.expensive_operation_buckets
      WHERE window_started_at < bucket - interval '1 day'
      ORDER BY window_started_at
      LIMIT 100
    );
  RETURN next_count <= p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_active_subscription(user_uuid uuid, check_env text DEFAULT 'live')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions
    WHERE user_id = user_uuid
      AND environment = check_env
      AND current_period_end IS NOT NULL
      AND current_period_end > now()
      AND status IN ('active','trialing','past_due','canceled')
  );
$$;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS revenuecat_event_id text,
  ADD COLUMN IF NOT EXISTS revenuecat_event_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_revenuecat_event_id_uniq
  ON public.subscriptions (revenuecat_event_id)
  WHERE revenuecat_event_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.apply_revenuecat_subscription_event(
  p_event_id text,
  p_event_at timestamptz,
  p_user_id uuid,
  p_product_id text,
  p_entitlement_id text,
  p_store_transaction_id text,
  p_status text,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer;
BEGIN
  IF p_event_id IS NULL OR btrim(p_event_id) = '' OR p_event_at IS NULL OR p_user_id IS NULL
     OR p_product_id IS NULL OR btrim(p_product_id) = ''
     OR p_entitlement_id IS NULL OR btrim(p_entitlement_id) = ''
     OR p_store_transaction_id IS NULL OR btrim(p_store_transaction_id) = ''
     OR p_status NOT IN ('active','canceled','expired','past_due') THEN
    RETURN false;
  END IF;

  INSERT INTO public.subscriptions (
    user_id, provider, revenuecat_app_user_id, entitlement_id, store_transaction_id,
    product_id, price_id, status, environment, current_period_start, current_period_end,
    cancel_at_period_end, revenuecat_event_id, revenuecat_event_at, updated_at
  ) VALUES (
    p_user_id, 'apple', p_user_id::text, p_entitlement_id, p_store_transaction_id,
    p_product_id, p_product_id, p_status, 'live', p_current_period_start, p_current_period_end,
    p_cancel_at_period_end, p_event_id, p_event_at, now()
  )
  ON CONFLICT (provider, store_transaction_id) WHERE store_transaction_id IS NOT NULL DO UPDATE SET
    user_id = EXCLUDED.user_id,
    revenuecat_app_user_id = EXCLUDED.revenuecat_app_user_id,
    entitlement_id = EXCLUDED.entitlement_id,
    product_id = EXCLUDED.product_id,
    price_id = EXCLUDED.price_id,
    status = EXCLUDED.status,
    environment = EXCLUDED.environment,
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    revenuecat_event_id = EXCLUDED.revenuecat_event_id,
    revenuecat_event_at = EXCLUDED.revenuecat_event_at,
    updated_at = now()
  WHERE public.subscriptions.revenuecat_event_at IS NULL
     OR public.subscriptions.revenuecat_event_at < EXCLUDED.revenuecat_event_at
     OR (
       public.subscriptions.revenuecat_event_at = EXCLUDED.revenuecat_event_at
       AND (
         CASE EXCLUDED.status
           WHEN 'expired' THEN 3 WHEN 'canceled' THEN 2 WHEN 'past_due' THEN 1 ELSE 0
         END
         >
         CASE public.subscriptions.status
           WHEN 'expired' THEN 3 WHEN 'canceled' THEN 2 WHEN 'past_due' THEN 1 ELSE 0
         END
         OR (
           EXCLUDED.status = public.subscriptions.status
           AND EXCLUDED.revenuecat_event_id > public.subscriptions.revenuecat_event_id
         )
       )
     );
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reserve_route_generation(uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.consume_expensive_operation(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event(text, timestamptz, uuid, text, text, text, text, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_active_subscription(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_route_generation(uuid, integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_expensive_operation(uuid, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event(text, timestamptz, uuid, text, text, text, text, timestamptz, timestamptz, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid, text) TO service_role;
