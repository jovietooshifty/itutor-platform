-- =====================================================
-- MIGRATION 281: CLASS-LEVEL PAUSE STATE ("Pause class")
-- =====================================================
-- Additive and idempotent. Builds on 227/228 (subscription pause) — billing
-- still runs on those columns; this only records the break on the CLASS so:
--
--  1. A class with no paying families still shows "Paused" (228 only wrote
--     the pause onto group_enrollments rows, so a free class or one with no
--     payers had no record beyond enrolment_closed_until, which has no start).
--  2. Sessions cancelled BY the break can be told apart from sessions the
--     tutor cancelled for any other reason, so ending the break sooner
--     restores exactly the ones the break took away.
--
-- Written only by the pause route (service role). The 228 closure guard is
-- extended to cover the two new groups columns for the same reason it covers
-- enrolment_closed_until: they have to move with the pause they belong to.
-- =====================================================

BEGIN;

ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS paused_from  timestamptz,
  ADD COLUMN IF NOT EXISTS paused_until timestamptz;

COMMENT ON COLUMN public.groups.paused_from IS
  'Class break start (Pause class). Set with paused_until by the tutor pause route. The class reads as paused while now < paused_until.';
COMMENT ON COLUMN public.groups.paused_until IS
  'Class break end; the class comes back on this date with no action from anyone. Mirrors enrolment_closed_until while a break is announced.';

ALTER TABLE public.group_session_occurrences
  ADD COLUMN IF NOT EXISTS cancelled_for_break boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.group_session_occurrences.cancelled_for_break IS
  'True when this occurrence was soft-cancelled by a class break. Ending the break early restores only these.';

CREATE INDEX IF NOT EXISTS idx_occurrences_cancelled_for_break
  ON public.group_session_occurrences (group_session_id, scheduled_start_at)
  WHERE cancelled_for_break;

CREATE OR REPLACE FUNCTION public.groups_enrolment_closure_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.is_privileged_request() THEN
    RETURN NEW;
  END IF;
  IF NEW.enrolment_closed_until IS DISTINCT FROM OLD.enrolment_closed_until
  OR NEW.paused_from            IS DISTINCT FROM OLD.paused_from
  OR NEW.paused_until           IS DISTINCT FROM OLD.paused_until THEN
    RAISE EXCEPTION 'class pause state is set by the pause flow'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- Backfill: a break already announced through 228 (enrolment closed into the
-- future) gets its window from the paused enrolments, where there are any.
UPDATE public.groups g
SET paused_until = g.enrolment_closed_until,
    paused_from  = (
      SELECT min(e.pause_start) FROM public.group_enrollments e
      WHERE e.group_id = g.id AND e.pause_reason = 'tutor_break'
    )
WHERE g.enrolment_closed_until IS NOT NULL
  AND g.enrolment_closed_until > now()
  AND g.paused_until IS NULL;

COMMIT;
