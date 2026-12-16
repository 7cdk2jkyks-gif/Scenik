-- RevenueCat promotional access is separate from paid subscriptions. No public writes/reads.
CREATE TABLE public.owner_testing_grants (
  transaction_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purchased_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  expired boolean NOT NULL DEFAULT false,
  CHECK (isfinite(purchased_at) AND isfinite(expires_at) AND expires_at > purchased_at)
);
CREATE INDEX owner_testing_grants_owner ON public.owner_testing_grants(user_id);
CREATE TABLE public.owner_testing_revocations (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revoked_before timestamptz NOT NULL CHECK (isfinite(revoked_before))
);
CREATE TABLE public.owner_testing_events (
  event_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
ALTER TABLE public.owner_testing_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_testing_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_testing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_testing_grants, public.owner_testing_revocations, public.owner_testing_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.owner_testing_grants, public.owner_testing_revocations, public.owner_testing_events TO service_role;

CREATE FUNCTION public.apply_owner_testing_event(p_event_id text, p_event_at timestamptz,
  p_user_id uuid, p_transaction_id text, p_kind text, p_purchased_at timestamptz, p_expires_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prior_owner uuid;
BEGIN
  IF p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 512 OR
     p_transaction_id IS NULL OR length(p_transaction_id) NOT BETWEEN 1 AND 512 OR
     p_kind IS NULL OR p_kind NOT IN ('grant','revoke','expire') OR
     p_event_at IS NULL OR NOT isfinite(p_event_at) OR p_event_at > now() + interval '1 minute' OR
     p_purchased_at IS NULL OR NOT isfinite(p_purchased_at) OR p_purchased_at > p_event_at OR
     p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= p_purchased_at OR
     NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_user_id AND NOT coalesce(is_anonymous,false)) THEN
    RETURN false;
  END IF;
  -- Serializes all events for one owner; unique transaction IDs prohibit transfers.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 619));
  SELECT user_id INTO prior_owner FROM public.owner_testing_grants WHERE transaction_id=p_transaction_id;
  IF prior_owner IS NOT NULL AND prior_owner <> p_user_id THEN RETURN false; END IF;
  INSERT INTO public.owner_testing_events(event_id,user_id) VALUES(p_event_id,p_user_id)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_kind='revoke' THEN
    -- RevenueCat revokes all promotional grants for an entitlement. The watermark
    -- also denies older grants delivered after cancellation, regardless of event ID.
    INSERT INTO public.owner_testing_revocations(user_id,revoked_before) VALUES(p_user_id,p_event_at)
      ON CONFLICT(user_id) DO UPDATE SET revoked_before=greatest(owner_testing_revocations.revoked_before,excluded.revoked_before);
    RETURN true;
  END IF;
  IF p_kind='expire' THEN
    -- Tombstone even if expiration arrives before the grant. Never revive a transaction.
    INSERT INTO public.owner_testing_grants(transaction_id,user_id,purchased_at,expires_at,expired)
      VALUES(p_transaction_id,p_user_id,p_purchased_at,p_expires_at,true)
      ON CONFLICT(transaction_id) DO UPDATE SET expired=true WHERE owner_testing_grants.user_id=excluded.user_id;
    RETURN FOUND;
  END IF;
  IF p_expires_at <= now() OR EXISTS(SELECT 1 FROM public.owner_testing_revocations
      WHERE user_id=p_user_id AND revoked_before >= p_purchased_at) THEN RETURN false; END IF;
  INSERT INTO public.owner_testing_grants(transaction_id,user_id,purchased_at,expires_at)
    VALUES(p_transaction_id,p_user_id,p_purchased_at,p_expires_at)
    ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION public.owner_testing_authorized(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.owner_testing_grants g JOIN auth.users u ON u.id=g.user_id
    LEFT JOIN public.owner_testing_revocations r ON r.user_id=g.user_id
    WHERE g.user_id=p_user_id AND NOT coalesce(u.is_anonymous,false)
      AND NOT g.expired AND g.purchased_at <= now() AND g.expires_at > now()
      AND (r.revoked_before IS NULL OR g.purchased_at > r.revoked_before)
  );
$$;
REVOKE ALL ON FUNCTION public.apply_owner_testing_event(text,timestamptz,uuid,text,text,timestamptz,timestamptz), public.owner_testing_authorized(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_owner_testing_event(text,timestamptz,uuid,text,text,timestamptz,timestamptz), public.owner_testing_authorized(uuid) TO service_role;
