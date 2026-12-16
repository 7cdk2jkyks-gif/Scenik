-- LOCAL ONLY: apply only after separate staging migration approval.
CREATE TABLE public.journey_memories_preferences (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK (version = 1),
 enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.journey_memories_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.journey_memories_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.journey_memories_preferences TO authenticated;
GRANT ALL ON public.journey_memories_preferences TO service_role;
CREATE POLICY "Owner memories preference" ON public.journey_memories_preferences FOR ALL TO authenticated
 USING (auth.uid() = user_id AND (auth.jwt()->>'is_anonymous')::boolean IS NOT TRUE)
 WITH CHECK (auth.uid() = user_id AND (auth.jwt()->>'is_anonymous')::boolean IS NOT TRUE);
-- Preference is not entitlement. Every create/export still uses fresh server subscription authority.
