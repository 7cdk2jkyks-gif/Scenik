-- One account-bound journey, independent of store introductory subscription offers.
CREATE TABLE public.introductory_journeys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid,
  request_hash text,
  mode text CHECK (mode IN ('planner','surprise')),
  reservation_token uuid,
  reserved_until timestamptz,
  consumed_at timestamptz,
  journey_id uuid REFERENCES public.journey_history(id),
  journey jsonb,
  transition_seen_at timestamptz,
  CHECK ((consumed_at IS NULL AND journey_id IS NULL AND journey IS NULL) OR
         (consumed_at IS NOT NULL AND journey_id IS NOT NULL AND jsonb_typeof(journey) = 'object'))
);
ALTER TABLE public.introductory_journeys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.introductory_journeys FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.introductory_journeys TO service_role;

-- First-party verified mailbox evidence only. Gmail dot/plus aliases identify the
-- same verified mailbox; other providers are left untouched to avoid false positives.
-- No IP identity, fingerprint, new PII store, or customer-visible risk classification.
CREATE FUNCTION public.introductory_mailbox(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN split_part(lower(email),'@',2) IN ('gmail.com','googlemail.com')
   THEN replace(split_part(split_part(lower(email),'@',1),'+',1),'.','') || '@gmail.com'
   ELSE lower(email) END FROM auth.users WHERE id=p_user_id AND email_confirmed_at IS NOT NULL
$$;

CREATE FUNCTION public.introductory_journey_eligible(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM auth.users WHERE id=p_user_id AND NOT is_anonymous
   AND (email_confirmed_at IS NOT NULL OR phone_confirmed_at IS NOT NULL))
 AND NOT EXISTS (SELECT 1 FROM public.journey_history WHERE user_id=p_user_id)
 AND NOT EXISTS (SELECT 1 FROM public.introductory_journeys j WHERE j.consumed_at IS NOT NULL
   AND public.introductory_mailbox(j.user_id)=public.introductory_mailbox(p_user_id))
$$;

CREATE FUNCTION public.introductory_journey_status(p_user_id uuid, p_mark_seen boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.introductory_journeys; available boolean; show_transition boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(public.introductory_mailbox(p_user_id),p_user_id::text),0));
 SELECT * INTO r FROM public.introductory_journeys WHERE user_id=p_user_id;
 available := r.consumed_at IS NULL AND public.introductory_journey_eligible(p_user_id)
   AND (r.reserved_until IS NULL OR r.reserved_until < now());
 show_transition := available AND r.transition_seen_at IS NULL;
 IF show_transition AND p_mark_seen THEN
   INSERT INTO public.introductory_journeys(user_id,transition_seen_at) VALUES(p_user_id,now())
   ON CONFLICT(user_id) DO UPDATE SET transition_seen_at=COALESCE(introductory_journeys.transition_seen_at,now());
 END IF;
 RETURN jsonb_build_object('available',available,'showTransition',show_transition,
   'journeyId',r.journey_id);
END $$;

CREATE FUNCTION public.reserve_introductory_journey(p_user_id uuid,p_request_id uuid,p_hash text,p_mode text,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.introductory_journeys;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(COALESCE(public.introductory_mailbox(p_user_id),p_user_id::text),0));
 INSERT INTO public.introductory_journeys(user_id) VALUES(p_user_id) ON CONFLICT DO NOTHING;
 SELECT * INTO r FROM public.introductory_journeys WHERE user_id=p_user_id FOR UPDATE;
 IF r.consumed_at IS NOT NULL THEN
   IF r.request_id=p_request_id AND r.request_hash=p_hash AND r.mode=p_mode THEN
     RETURN jsonb_build_object('kind','replay','journey',r.journey);
   END IF;
   RETURN jsonb_build_object('kind','unavailable');
 END IF;
 IF NOT public.introductory_journey_eligible(p_user_id) THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
 IF EXISTS (SELECT 1 FROM public.introductory_journeys j WHERE j.user_id<>p_user_id AND j.reserved_until>now()
   AND public.introductory_mailbox(j.user_id)=public.introductory_mailbox(p_user_id))
   THEN RETURN jsonb_build_object('kind','busy'); END IF;
 IF r.reserved_until > now() THEN RETURN jsonb_build_object('kind','busy'); END IF;
 UPDATE public.introductory_journeys SET request_id=p_request_id,request_hash=p_hash,mode=p_mode,
   reservation_token=p_token,reserved_until=now()+interval '10 minutes' WHERE user_id=p_user_id;
 RETURN jsonb_build_object('kind','reserved');
END $$;

CREATE FUNCTION public.release_introductory_journey(p_user_id uuid,p_token uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 UPDATE public.introductory_journeys SET reservation_token=NULL,reserved_until=NULL
 WHERE user_id=p_user_id AND reservation_token=p_token AND consumed_at IS NULL
$$;

CREATE FUNCTION public.complete_introductory_journey(p_user_id uuid,p_token uuid,p_history jsonb,p_journey jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.introductory_journeys;
BEGIN
 SELECT * INTO r FROM public.introductory_journeys WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR r.reservation_token IS NULL OR r.reserved_until IS NULL
   OR r.reservation_token IS DISTINCT FROM p_token OR r.consumed_at IS NOT NULL
   OR r.reserved_until < now() THEN RAISE EXCEPTION 'INTRODUCTORY_RESERVATION_EXPIRED'; END IF;
 IF p_history->>'id' IS DISTINCT FROM r.request_id::text OR p_history->>'mode' IS DISTINCT FROM r.mode
   OR p_journey->>'journey_history_id' IS DISTINCT FROM r.request_id::text
   OR NOT COALESCE((p_journey#>>'{directions,durationSeconds}')::numeric > 0,false)
   OR NOT COALESCE((p_journey#>>'{directions,distanceMeters}')::numeric > 0,false)
   THEN RAISE EXCEPTION 'INTRODUCTORY_JOURNEY_INVALID'; END IF;
 PERFORM public.record_generated_journey(r.request_id,p_user_id,r.mode,p_history->>'mood',p_history->>'theme',
   (p_history->>'requestedExtraMinutes')::integer,(p_history->>'requestedDriveMinutes')::integer,
   (p_history->>'plannedDistanceM')::integer,(p_history->>'plannedDurationS')::integer,
   (p_history->>'measuredExtraSeconds')::integer,p_history->>'destinationPlaceId',p_history->>'destinationRegionCode',
   (p_history->>'discoveryCountPresented')::integer,(p_history->>'discoveryCountEncountered')::integer,
   (p_history->>'communitySourceRouteId')::uuid,COALESCE(p_history->'preferences','{}'::jsonb));
 UPDATE public.introductory_journeys SET consumed_at=now(),journey_id=r.request_id,journey=p_journey,
   reservation_token=NULL,reserved_until=NULL WHERE user_id=p_user_id;
END $$;

CREATE FUNCTION public.read_introductory_journey(p_user_id uuid,p_journey_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT journey FROM public.introductory_journeys WHERE user_id=p_user_id AND journey_id=p_journey_id AND consumed_at IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.introductory_journey_eligible(uuid), public.introductory_journey_status(uuid,boolean),
 public.reserve_introductory_journey(uuid,uuid,text,text,uuid),public.release_introductory_journey(uuid,uuid),
 public.complete_introductory_journey(uuid,uuid,jsonb,jsonb),public.read_introductory_journey(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.introductory_journey_eligible(uuid), public.introductory_journey_status(uuid,boolean),
 public.reserve_introductory_journey(uuid,uuid,text,text,uuid),public.release_introductory_journey(uuid,uuid),
 public.complete_introductory_journey(uuid,uuid,jsonb,jsonb),public.read_introductory_journey(uuid,uuid) TO service_role;

REVOKE ALL ON FUNCTION public.introductory_mailbox(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.introductory_mailbox(uuid) TO service_role;
