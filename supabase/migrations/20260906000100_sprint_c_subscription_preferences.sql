-- Sprint C: account-owned journey preferences and authoritative RevenueCat
-- period classification. Apply only after the application batch is approved.

CREATE TABLE IF NOT EXISTS public.journey_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  onboarding_version integer NOT NULL CHECK (onboarding_version > 0),
  onboarding_completed_at timestamptz,
  driving_priorities jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(driving_priorities) = 'array' AND jsonb_array_length(driving_priorities) <= 5
      AND pg_column_size(driving_priorities) <= 2048
      AND NOT jsonb_path_exists(driving_priorities, '$[*] ? (@.type() != "string")')),
  preferred_themes jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(preferred_themes) = 'array' AND jsonb_array_length(preferred_themes) <= 5
      AND pg_column_size(preferred_themes) <= 2048
      AND NOT jsonb_path_exists(preferred_themes, '$[*] ? (@.type() != "string")')),
  preferred_moods jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(preferred_moods) = 'array' AND jsonb_array_length(preferred_moods) <= 5
      AND pg_column_size(preferred_moods) <= 2048
      AND NOT jsonb_path_exists(preferred_moods, '$[*] ? (@.type() != "string")')),
  preferred_extra_time integer NOT NULL CHECK (preferred_extra_time IN (10,20,30,45,60)),
  journey_occasions jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(journey_occasions) = 'array' AND jsonb_array_length(journey_occasions) <= 5
      AND pg_column_size(journey_occasions) <= 2048
      AND NOT jsonb_path_exists(journey_occasions, '$[*] ? (@.type() != "string")')),
  travel_companions jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(travel_companions) = 'array' AND jsonb_array_length(travel_companions) <= 4
      AND pg_column_size(travel_companions) <= 2048
      AND NOT jsonb_path_exists(travel_companions, '$[*] ? (@.type() != "string")')),
  detour_priorities jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(detour_priorities) = 'array' AND jsonb_array_length(detour_priorities) <= 5
      AND pg_column_size(detour_priorities) <= 2048
      AND NOT jsonb_path_exists(detour_priorities, '$[*] ? (@.type() != "string")')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.journey_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.journey_preferences FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.journey_preferences TO authenticated;
GRANT ALL ON public.journey_preferences TO service_role;

DROP POLICY IF EXISTS "Users read own journey preferences" ON public.journey_preferences;
CREATE POLICY "Users read own journey preferences" ON public.journey_preferences
  FOR SELECT TO authenticated USING (
    auth.uid() = user_id AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );
DROP POLICY IF EXISTS "Users insert own journey preferences" ON public.journey_preferences;
CREATE POLICY "Users insert own journey preferences" ON public.journey_preferences
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = user_id AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
  );
DROP POLICY IF EXISTS "Users update own journey preferences" ON public.journey_preferences;
CREATE POLICY "Users update own journey preferences" ON public.journey_preferences
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false)
  WITH CHECK (auth.uid() = user_id AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS period_type text NOT NULL DEFAULT 'unknown'
  CHECK (period_type IN ('trial','intro','normal','promo','unknown'));

CREATE OR REPLACE FUNCTION public.apply_revenuecat_subscription_event(
  p_event_id text, p_event_at timestamptz, p_user_id uuid, p_product_id text,
  p_entitlement_id text, p_store_transaction_id text, p_status text,
  p_current_period_start timestamptz, p_current_period_end timestamptz,
  p_cancel_at_period_end boolean, p_period_type text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer;
BEGIN
  IF p_event_id IS NULL OR btrim(p_event_id) = '' OR p_event_at IS NULL OR p_user_id IS NULL
     OR p_product_id IS NULL OR btrim(p_product_id) = '' OR p_entitlement_id IS NULL
     OR btrim(p_entitlement_id) = '' OR p_store_transaction_id IS NULL
     OR btrim(p_store_transaction_id) = ''
     OR p_status NOT IN ('active','trialing','canceled','expired','past_due')
     OR p_period_type NOT IN ('trial','intro','normal','promo','unknown') THEN RETURN false;
  END IF;
  INSERT INTO public.subscriptions (
    user_id,provider,revenuecat_app_user_id,entitlement_id,store_transaction_id,
    product_id,price_id,status,environment,current_period_start,current_period_end,
    cancel_at_period_end,revenuecat_event_id,revenuecat_event_at,period_type,updated_at
  ) VALUES (
    p_user_id,'apple',p_user_id::text,p_entitlement_id,p_store_transaction_id,
    p_product_id,p_product_id,p_status,'live',p_current_period_start,p_current_period_end,
    p_cancel_at_period_end,p_event_id,p_event_at,p_period_type,now()
  ) ON CONFLICT (provider,store_transaction_id) WHERE store_transaction_id IS NOT NULL DO UPDATE SET
    user_id=EXCLUDED.user_id,revenuecat_app_user_id=EXCLUDED.revenuecat_app_user_id,
    entitlement_id=EXCLUDED.entitlement_id,product_id=EXCLUDED.product_id,
    price_id=EXCLUDED.price_id,status=EXCLUDED.status,environment=EXCLUDED.environment,
    current_period_start=EXCLUDED.current_period_start,current_period_end=EXCLUDED.current_period_end,
    cancel_at_period_end=EXCLUDED.cancel_at_period_end,revenuecat_event_id=EXCLUDED.revenuecat_event_id,
    revenuecat_event_at=EXCLUDED.revenuecat_event_at,period_type=EXCLUDED.period_type,updated_at=now()
  WHERE public.subscriptions.revenuecat_event_at IS NULL
     OR public.subscriptions.revenuecat_event_at < EXCLUDED.revenuecat_event_at
     OR (public.subscriptions.revenuecat_event_at = EXCLUDED.revenuecat_event_at AND
       ((CASE EXCLUDED.status WHEN 'expired' THEN 3 WHEN 'canceled' THEN 2 WHEN 'past_due' THEN 1 ELSE 0 END) >
        (CASE public.subscriptions.status WHEN 'expired' THEN 3 WHEN 'canceled' THEN 2 WHEN 'past_due' THEN 1 ELSE 0 END)
        OR (EXCLUDED.status = public.subscriptions.status AND EXCLUDED.revenuecat_event_id > public.subscriptions.revenuecat_event_id)));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

REVOKE EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event(text,timestamptz,uuid,text,text,text,text,timestamptz,timestamptz,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event(text,timestamptz,uuid,text,text,text,text,timestamptz,timestamptz,boolean,text) TO service_role;
