-- 341_student_level_school_year.sql
--
-- Student year levels age with the school year: on 1 July every student in
-- Form 1 to Form 4 moves up one level, and Lower 6 moves to Upper 6. Form 5 is
-- NOT moved: that student is asked whether they are entering Form 6.
-- /api/cron/progress-student-levels does the moving; this adds what it needs.
--
--   profiles.form_level_school_year  the school year in which profiles.form_level
--                                    was last true. Same idea as
--                                    groups.form_level_school_year (migration 262).
--
-- Additive only. The cron answers skipped:'schema_missing' until this is applied.
--
-- ── SCHOOL YEAR ─────────────────────────────────────────────────────────────
-- School year Y runs 1 Jul Y - 30 Jun Y+1 on Trinidad wall-clock time. The
-- function is redefined here (identically to migration 262) so this migration
-- stands alone: 262 may not be on every database yet.
--
-- Existing students take the CURRENT school year from the ADD COLUMN default:
-- their level is taken as true today, so nobody moves until the next 1 July. The
-- default is a non-volatile expression evaluated once and stored as the column's
-- missing value, so no row is rewritten and profiles.updated_at (which feeds the
-- Customer.io watermark) is not bumped for every account.
--
-- ── THE STAMP FOLLOWS THE LEVEL ────────────────────────────────────────────
-- Whoever changes form_level (the student in their profile, a parent, an admin,
-- sign-up) is telling us what the level is NOW, so the stamp is re-set to the
-- current school year. Only the cron writes the stamp itself, and only it may
-- set a stamp that is not "now" (server code only: a browser write of the
-- stamp is put back, as migration 262 does for groups).

CREATE OR REPLACE FUNCTION public.trinidad_school_year(at_ts timestamptz DEFAULT now())
RETURNS smallint
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT extract(year FROM ((at_ts AT TIME ZONE 'America/Port_of_Spain') - interval '6 months'))::smallint
$$;

GRANT EXECUTE ON FUNCTION public.trinidad_school_year(timestamptz) TO anon, authenticated, service_role;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS form_level_school_year smallint NOT NULL
    DEFAULT public.trinidad_school_year();

COMMENT ON COLUMN public.profiles.form_level_school_year IS
  'School year in which form_level was last true. Re-set whenever form_level is changed; advanced by /api/cron/progress-student-levels on 1 July.';

CREATE OR REPLACE FUNCTION public.profiles_stamp_level_year()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  privileged boolean := public.is_privileged_request();
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A new account's level is true today, whatever the client sent.
    IF NOT privileged OR NEW.form_level_school_year IS NULL THEN
      NEW.form_level_school_year := public.trinidad_school_year();
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.form_level IS DISTINCT FROM OLD.form_level THEN
    -- The level was just stated, so it is true this school year. The one
    -- exception is server code that sets the stamp in the same statement (the
    -- cron moving a student up), which keeps what it wrote.
    IF NOT privileged OR NEW.form_level_school_year IS NOT DISTINCT FROM OLD.form_level_school_year THEN
      NEW.form_level_school_year := public.trinidad_school_year();
    END IF;
  ELSIF NOT privileged THEN
    -- Not changing the level, so a browser cannot change the stamp either.
    NEW.form_level_school_year := OLD.form_level_school_year;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_stamp_level_year ON public.profiles;
CREATE TRIGGER profiles_stamp_level_year
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_stamp_level_year();

-- The cron's candidate query: students a year or more behind, by level.
CREATE INDEX IF NOT EXISTS profiles_level_progression_idx
  ON public.profiles (form_level_school_year, id)
  WHERE role = 'student' AND form_level IN ('Form 1', 'Form 2', 'Form 3', 'Form 4', 'Form 5', 'Lower 6');
