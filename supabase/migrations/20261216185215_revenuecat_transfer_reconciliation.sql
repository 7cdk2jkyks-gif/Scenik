-- Local candidate. All reconciliation evidence is server-only. No client grants.
CREATE TABLE public.revenuecat_reconciliation_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), revision bigint NOT NULL DEFAULT 0
);
INSERT INTO public.revenuecat_reconciliation_clock VALUES(true,0);
CREATE TABLE public.revenuecat_transfer_inbox (
  event_id text PRIMARY KEY, event_at timestamptz NOT NULL, sources text[] NOT NULL,
  destinations text[] NOT NULL, completed boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.revenuecat_owner_permits (
  transaction_xid bigint NOT NULL, transaction_id text NOT NULL, new_owner uuid NOT NULL,
  PRIMARY KEY(transaction_xid,transaction_id)
);
ALTER TABLE public.revenuecat_reconciliation_clock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revenuecat_transfer_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revenuecat_owner_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.revenuecat_reconciliation_clock,public.revenuecat_transfer_inbox,public.revenuecat_owner_permits FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.revenuecat_reconciliation_clock,public.revenuecat_transfer_inbox TO service_role;
ALTER TABLE public.subscriptions ADD COLUMN revenuecat_transfer_at timestamptz;
CREATE OR REPLACE FUNCTION public.guard_apple_subscription_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.provider='apple' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.revenuecat_app_user_id IS DISTINCT FROM OLD.revenuecat_app_user_id)
  AND NOT EXISTS(SELECT 1 FROM public.revenuecat_owner_permits WHERE transaction_xid=txid_current() AND transaction_id=OLD.store_transaction_id AND new_owner=NEW.user_id AND NEW.revenuecat_app_user_id=NEW.user_id::text)
  THEN RAISE EXCEPTION 'RevenueCat ownership reconciliation required' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END; $$;
CREATE FUNCTION public.receive_revenuecat_transfer(p_id text,p_at timestamptz,p_from text[],p_to text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.revenuecat_transfer_inbox;
BEGIN
  IF p_id IS NULL OR length(p_id)=0 OR p_at IS NULL OR p_at>now()+interval '1 minute' OR cardinality(p_from) NOT BETWEEN 1 AND 20 OR cardinality(p_to) NOT BETWEEN 1 AND 20 OR p_from && p_to THEN RAISE EXCEPTION 'Invalid transfer'; END IF;
  INSERT INTO public.revenuecat_transfer_inbox(event_id,event_at,sources,destinations) VALUES(p_id,p_at,p_from,p_to) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT e FROM public.revenuecat_transfer_inbox WHERE event_id=p_id;
  IF e.event_at<>p_at OR e.sources<>p_from OR e.destinations<>p_to THEN RAISE EXCEPTION 'Transfer identity conflict'; END IF;
  RETURN e.completed;
END; $$;
CREATE FUNCTION public.apply_revenuecat_transfer(p_id text,p_revision bigint,p_evidence jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.revenuecat_transfer_inbox; r public.subscriptions; item jsonb; destination uuid; n integer:=0; expected integer;
BEGIN
  PERFORM 1 FROM public.revenuecat_reconciliation_clock WHERE singleton FOR UPDATE;
  SELECT * INTO STRICT e FROM public.revenuecat_transfer_inbox WHERE event_id=p_id FOR UPDATE;
  IF e.completed THEN RETURN false; END IF;
  IF (SELECT revision FROM public.revenuecat_reconciliation_clock WHERE singleton)<>p_revision THEN RAISE EXCEPTION 'Reconciliation changed; retry'; END IF;
  IF jsonb_typeof(p_evidence)<>'array' OR jsonb_array_length(p_evidence)>20 THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
  SELECT count(*) INTO expected FROM public.subscriptions WHERE provider='apple' AND environment='live' AND user_id::text=ANY(e.sources||e.destinations);
  IF expected<>jsonb_array_length(p_evidence) THEN RAISE EXCEPTION 'Incomplete reconciliation'; END IF;
  IF (SELECT count(DISTINCT x->>'transaction') FROM jsonb_array_elements(p_evidence) x)<>expected THEN RAISE EXCEPTION 'Duplicate evidence'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_evidence) ORDER BY value->>'transaction' LOOP
    SELECT * INTO STRICT r FROM public.subscriptions WHERE provider='apple' AND environment='live' AND store_transaction_id=item->>'transaction' AND user_id::text=ANY(e.sources||e.destinations) FOR UPDATE;
    IF (item->>'observed_at')::timestamptz IS NULL OR (item->>'observed_at')::timestamptz < clock_timestamp()-interval '30 seconds' OR (item->>'observed_at')::timestamptz>clock_timestamp()+interval '5 seconds' THEN RAISE EXCEPTION 'Stale evidence'; END IF;
    IF r.revenuecat_transfer_at IS NOT NULL AND r.revenuecat_transfer_at>=e.event_at THEN CONTINUE; END IF;
    destination=(item->>'owner')::uuid;
    IF item->>'status' NOT IN ('active','trialing','expired') OR item->>'status' IS NULL THEN RAISE EXCEPTION 'Invalid status'; END IF;
    IF destination IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=destination) THEN RAISE EXCEPTION 'Missing destination'; END IF;
    -- Current authoritative owner may have moved again since this event: never infer it from arrays.
    IF destination IS NOT NULL THEN
      INSERT INTO public.revenuecat_owner_permits VALUES(txid_current(),r.store_transaction_id,destination);
    END IF;
    UPDATE public.subscriptions SET user_id=COALESCE(destination,user_id), revenuecat_app_user_id=COALESCE(destination::text,revenuecat_app_user_id),
      status=CASE WHEN destination IS NULL OR (item->>'end')::timestamptz IS NULL OR (item->>'end')::timestamptz<=now() THEN 'expired' ELSE item->>'status' END,
      current_period_end=(item->>'end')::timestamptz, revenuecat_transfer_at=e.event_at, updated_at=now()
    WHERE id=r.id;
    DELETE FROM public.revenuecat_owner_permits WHERE transaction_xid=txid_current() AND transaction_id=r.store_transaction_id;
    n=n+1;
  END LOOP;
  UPDATE public.revenuecat_transfer_inbox SET completed=true WHERE event_id=p_id;
  UPDATE public.revenuecat_reconciliation_clock SET revision=revision+1 WHERE singleton;
  RETURN n>0;
END; $$;
-- Serialize ordinary writes with transfer snapshots, including transfers before the first purchase.
CREATE FUNCTION public.apply_revenuecat_verified_event(p_revision bigint,p_event jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE changed boolean; watermark timestamptz;
BEGIN
  PERFORM 1 FROM public.revenuecat_reconciliation_clock WHERE singleton FOR UPDATE;
  IF (SELECT revision FROM public.revenuecat_reconciliation_clock WHERE singleton)<>p_revision THEN RAISE EXCEPTION 'Reconciliation changed; retry'; END IF;
  IF (p_event->>'observedAt')::timestamptz IS NULL OR (p_event->>'observedAt')::timestamptz < clock_timestamp()-interval '30 seconds' OR (p_event->>'observedAt')::timestamptz>clock_timestamp()+interval '5 seconds' THEN RAISE EXCEPTION 'Stale evidence'; END IF;
  SELECT revenuecat_transfer_at INTO watermark FROM public.subscriptions WHERE provider='apple' AND store_transaction_id=p_event->>'transactionId';
  IF watermark IS NOT NULL AND (p_event->>'eventAt')::timestamptz<=watermark THEN RETURN false; END IF;
  INSERT INTO public.revenuecat_owner_permits VALUES(txid_current(),p_event->>'transactionId',(p_event->>'userId')::uuid);
  changed=public.apply_revenuecat_subscription_event(p_event->>'eventId',(p_event->>'eventAt')::timestamptz,(p_event->>'userId')::uuid,p_event->>'productId',p_event->>'entitlementId',p_event->>'transactionId',p_event->>'status',(p_event->>'periodStart')::timestamptz,(p_event->>'periodEnd')::timestamptz,(p_event->>'cancelAtPeriodEnd')::boolean,p_event->>'periodType');
  DELETE FROM public.revenuecat_owner_permits WHERE transaction_xid=txid_current() AND transaction_id=p_event->>'transactionId';
  UPDATE public.revenuecat_reconciliation_clock SET revision=revision+1 WHERE singleton;
  RETURN changed;
END; $$;
REVOKE ALL ON FUNCTION public.receive_revenuecat_transfer(text,timestamptz,text[],text[]), public.apply_revenuecat_transfer(text,bigint,jsonb), public.apply_revenuecat_verified_event(bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receive_revenuecat_transfer(text,timestamptz,text[],text[]), public.apply_revenuecat_transfer(text,bigint,jsonb), public.apply_revenuecat_verified_event(bigint,jsonb) TO service_role;

-- Old RPCs cannot bypass the reconciliation clock during deployment overlap.
DO $$
DECLARE signature regprocedure;
BEGIN
  FOR signature IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='apply_revenuecat_subscription_event'
  LOOP EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM service_role',signature); END LOOP;
END; $$;
