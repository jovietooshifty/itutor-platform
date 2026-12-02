-- One "how did it go?" email per (student, tutor), ever.
--
-- A rating is one per (student, tutor) and later sessions overwrite it, so the
-- prompt is claimed per pair, not per session: a student in weekly lessons is
-- asked once, not every week. The cron claims by inserting here BEFORE sending,
-- so an overlapping run, redeploy or retry cannot send twice.
--
-- Sending is off until app_runtime_config has rating_prompt_email = 'true'.

CREATE TABLE IF NOT EXISTS public.session_rating_prompts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tutor_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id  uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  error       text,
  CONSTRAINT session_rating_prompts_pair_unique UNIQUE (student_id, tutor_id)
);

-- Service role only: no policies, so no client can read or write it.
ALTER TABLE public.session_rating_prompts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_rating_prompts FROM anon, authenticated;
