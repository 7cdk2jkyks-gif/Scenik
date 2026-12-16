-- V1 anti-abuse signal, NOT an atomic per-device reservation. Apple holds the
-- durable redeemed bit. This outbox coordinates only post-success writes.
-- No user/history FK: account deletion cannot cancel a pending device write.
CREATE TABLE public.introductory_device_writes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 token_envelope text CHECK (length(token_envelope) <= 32768),
 classification text NOT NULL CHECK (classification IN ('unused','unknown','token_unavailable','configuration_unavailable')),
 state text NOT NULL CHECK (state IN ('pending','reconciled','unresolved')),
 attempts integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid,
 lease_until timestamptz,
 last_code text CHECK(last_code IN ('unavailable','invalid_token','configuration_unavailable','envelope_invalid','expired')),
 CHECK (state <> 'pending' OR token_envelope IS NOT NULL),
 CHECK (state = 'pending' OR token_envelope IS NULL)
);
ALTER TABLE public.introductory_device_writes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.introductory_device_writes FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.introductory_device_writes TO service_role;

CREATE FUNCTION public.complete_introductory_journey_with_device(
 p_user_id uuid,p_token uuid,p_history jsonb,p_journey jsonb,
 p_device_envelope text,p_device_classification text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 -- Existing validation, history persistence and consumption remain authoritative.
 PERFORM public.complete_introductory_journey(p_user_id,p_token,p_history,p_journey);
 INSERT INTO public.introductory_device_writes(token_envelope,classification,state)
 VALUES(p_device_envelope,p_device_classification,CASE WHEN p_device_envelope IS NULL THEN 'unresolved' ELSE 'pending' END);
END $$;

CREATE FUNCTION public.claim_introductory_device_writes(p_limit integer,p_lease uuid)
RETURNS SETOF public.introductory_device_writes LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF p_lease IS NULL THEN RAISE EXCEPTION 'INVALID_LEASE'; END IF;
 -- Bounded retention of ephemeral encrypted Apple tokens. No false success.
 UPDATE public.introductory_device_writes SET state='unresolved',token_envelope=NULL,last_code='expired',lease_token=NULL,lease_until=NULL
 WHERE state='pending' AND expires_at<=now() AND (lease_until IS NULL OR lease_until<=now());
 DELETE FROM public.introductory_device_writes WHERE state<>'pending' AND created_at<now()-interval '30 days';
 RETURN QUERY WITH candidates AS (
  SELECT id FROM public.introductory_device_writes
  WHERE state='pending' AND expires_at>now() AND next_attempt_at<=now()
   AND (lease_until IS NULL OR lease_until<=now())
  ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT greatest(0,least(p_limit,2))
 ) UPDATE public.introductory_device_writes w SET lease_token=p_lease,lease_until=now()+interval '60 seconds',attempts=w.attempts+1
 FROM candidates c WHERE w.id=c.id RETURNING w.*;
END $$;

CREATE FUNCTION public.finish_introductory_device_write(p_id uuid,p_lease uuid,p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF p_code IS NOT NULL AND p_code NOT IN ('unavailable','invalid_token','configuration_unavailable','envelope_invalid')
 THEN RAISE EXCEPTION 'INVALID_CLASSIFICATION'; END IF;
 UPDATE public.introductory_device_writes SET
 state=CASE WHEN p_code IS NULL THEN 'reconciled' WHEN p_code IN ('invalid_token','envelope_invalid') THEN 'unresolved' ELSE 'pending' END,
 token_envelope=CASE WHEN p_code IS NULL OR p_code IN ('invalid_token','envelope_invalid') THEN NULL ELSE token_envelope END,
 last_code=p_code,lease_token=NULL,lease_until=NULL,
 next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7)))::integer)
 WHERE id=p_id AND lease_token=p_lease AND state='pending';
END $$;
REVOKE ALL ON FUNCTION public.complete_introductory_journey_with_device(uuid,uuid,jsonb,jsonb,text,text),
 public.claim_introductory_device_writes(integer,uuid),public.finish_introductory_device_write(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_introductory_journey_with_device(uuid,uuid,jsonb,jsonb,text,text),
 public.claim_introductory_device_writes(integer,uuid),public.finish_introductory_device_write(uuid,uuid,text) TO service_role;
