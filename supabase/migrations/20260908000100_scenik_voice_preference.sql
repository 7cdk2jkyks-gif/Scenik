-- Account-bound, provider-neutral Scenik voice selection.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS scenik_voice text NOT NULL DEFAULT 'voice_1';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_scenik_voice_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_scenik_voice_check
  CHECK (scenik_voice IN ('voice_1', 'voice_2'));

-- Rollback: ALTER TABLE public.profiles DROP COLUMN scenik_voice;
