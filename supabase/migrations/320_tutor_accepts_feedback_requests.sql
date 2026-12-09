-- =====================================================
-- TUTOR FEEDBACK SWITCH
-- =====================================================
-- A tutor decides, from Settings, whether they give feedback at all. When it is
-- off, /api/feedback/requests answers a student's or parent's request with a
-- plain "not giving feedback right now" instead of opening a request nobody
-- will answer, and the Clients screen hides the feedback actions.
--
-- DEFAULT TRUE: every tutor so far has been asked for feedback and none has had
-- a way to decline, so "on" is the behaviour they have today.
--
-- ADD COLUMN ... DEFAULT fills existing rows as part of the DDL, so no UPDATE
-- runs and no row-level trigger on profiles fires (see 257's note on why).
--
-- The code tolerates this column being absent (it reads as "on"), so shipping
-- the code before applying this is safe; the switch simply cannot save until
-- the column exists.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS accepts_feedback_requests boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.profiles.accepts_feedback_requests IS
  'Tutor-controlled. false = feedback requests are refused and the Clients feedback actions are hidden.';
