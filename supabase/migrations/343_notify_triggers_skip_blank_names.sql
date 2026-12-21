-- 343: the three booking notification triggers name a person with
--   COALESCE(display_name, username, full_name)
-- which has two faults: it reads the username before the full name, and an EMPTY
-- display_name counts as set, so a blank name shows as nothing. The app reads
-- display_name, then full_name, then username (lib/utils/displayName.ts), skipping
-- blanks. This makes the triggers say the same.
--
-- It rewrites the LIVE definition of each function rather than pasting a copy of
-- migration 015, because prod and staging have drifted and a pasted copy would
-- overwrite whatever differs. A function that no longer contains the old expression
-- is left alone, so running this twice changes nothing.
--
-- Apply by script to staging, never `supabase db push`.

DO $$
DECLARE
  fn text;
  def text;
  old_expr constant text := 'COALESCE(display_name, username, full_name)';
  new_expr constant text := 'COALESCE(NULLIF(btrim(display_name), ''''), NULLIF(btrim(full_name), ''''), username)';
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'notify_on_booking_request',
    'notify_on_booking_status_change',
    'notify_on_booking_message'
  ] LOOP
    SELECT pg_get_functiondef(p.oid) INTO def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = fn
    LIMIT 1;

    IF def IS NOT NULL AND position(old_expr IN def) > 0 THEN
      EXECUTE replace(def, old_expr, new_expr);
    END IF;
  END LOOP;
END $$;
