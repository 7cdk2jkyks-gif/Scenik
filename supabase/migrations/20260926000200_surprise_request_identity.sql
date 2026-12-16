-- One durable claim per Surprise request, including failures. Reusing a request
-- cannot repeat provider work on another server instance. Retry is a new user action.
CREATE TABLE public.surprise_generation_requests (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.surprise_generation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.surprise_generation_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.surprise_generation_requests TO service_role;
CREATE INDEX surprise_generation_requests_owner_idx ON public.surprise_generation_requests(user_id);
