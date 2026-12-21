-- 286: Hold a crash-course fee until the course has ended
--
-- FOUNDER DECISION (Product Sprint, Nov 2026): the tutor's share of a crash
-- course fee is held — owed, not released — until the course END DATE, and is
-- then released with the normal weekly payout batch. NOT 7 days after payment,
-- which is what every other group payment gets.
--
-- Why: the fee pays for the whole course up front. Releasing it a week after
-- payment would pay the tutor for teaching that has not happened yet, and a
-- refund for a course that is cancelled part-way would then have nothing to
-- take back.
--
-- WHAT CHANGES (only for subscription_payments.type = 'course_fee', migration
-- 285): the row flips to release_ready once the course's end_date is in the
-- past in Trinidad time — the day after the last day of the course. The 7-day
-- grace after payment does not apply to it: a student who joins on the last
-- day is still paid out with the first batch after the course ends.
--
--   * A course with end_date NULL is never released. The groups CHECK from 285
--     makes that unreachable for a crash course; if it ever happens, money we
--     cannot date is money we do not pay out (the same rule 205 uses for a
--     SECURED spot with no release_date).
--   * end_date is read live from groups, so a course whose end date moves
--     later holds the money until the new date.
--   * A refunded course fee (lib/payments/courseFeeRefund.ts) has its ledger
--     row set to 'reversed' and never reaches this function, which only reads
--     status = 'owed'. admin_hold rows are excluded the same way.
--
-- EVERYTHING ELSE IS UNCHANGED. This is migration 205's function, copied from
-- the LIVE staging definition (pg_get_functiondef, 2026-11-28 — identical to
-- 205 apart from comments; nothing later redefines it), with one extra branch
-- condition. 1:1 sessions, subscriptions, credit months and secured spots
-- release exactly as before.
--
-- TIMEZONE: compared in Trinidad local time, as 205 does for release_date.

BEGIN;

CREATE OR REPLACE FUNCTION public.flip_owed_to_release_ready(p_grace_hours int DEFAULT 168)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cutoff         timestamptz := now() - (p_grace_hours::text || ' hours')::interval;
  v_today          date        := (now() AT TIME ZONE 'America/Port_of_Spain')::date;
  v_lines_flipped  int := 0;
  v_tutors_updated int := 0;
  v_total_amount   numeric := 0;
BEGIN
  IF p_grace_hours IS NULL OR p_grace_hours < 0 THEN
    RAISE EXCEPTION 'p_grace_hours must be a non-negative integer';
  END IF;

  WITH flipped AS (
    UPDATE payout_ledger pl
    SET status = 'release_ready', updated_at = now()
    WHERE pl.status = 'owed'
      AND (
        -- 1:1 sessions — unchanged
        EXISTS (
          SELECT 1 FROM sessions s
          WHERE s.id = pl.session_id
            AND s.charged_at IS NOT NULL
            AND s.charged_at < v_cutoff
        )
        -- Group classes: subscriptions, credit months and secured spots —
        -- unchanged, except that a course fee is no longer released here.
        OR EXISTS (
          SELECT 1
          FROM subscription_payments sp
          LEFT JOIN group_enrollments ge ON ge.id = sp.enrollment_id
          WHERE sp.id = pl.subscription_payment_id
            AND sp.type IS DISTINCT FROM 'course_fee'
            AND sp.status  = 'PAID'
            AND sp.paid_at IS NOT NULL
            AND sp.paid_at < v_cutoff
            AND (
              ge.id IS NULL
              OR ge.status <> 'SECURED'
              OR (ge.release_date IS NOT NULL AND ge.release_date <= v_today)
            )
        )
        -- 286: crash-course fees — held until the course has ended.
        OR EXISTS (
          SELECT 1
          FROM subscription_payments sp
          JOIN groups g ON g.id = sp.group_id
          WHERE sp.id = pl.subscription_payment_id
            AND sp.type = 'course_fee'
            AND sp.status = 'PAID'
            AND sp.paid_at IS NOT NULL
            AND g.end_date IS NOT NULL
            AND g.end_date < v_today
        )
      )
    RETURNING pl.tutor_id, pl.amount_ttd
  ),
  per_tutor AS (
    SELECT tutor_id, SUM(amount_ttd) AS total
    FROM flipped
    GROUP BY tutor_id
  ),
  balance_upsert AS (
    INSERT INTO tutor_balances (tutor_id, pending_ttd, available_ttd, last_updated)
    SELECT tutor_id, 0, total, now() FROM per_tutor
    ON CONFLICT (tutor_id) DO UPDATE
    SET pending_ttd   = GREATEST(tutor_balances.pending_ttd - EXCLUDED.available_ttd, 0),
        available_ttd = tutor_balances.available_ttd + EXCLUDED.available_ttd,
        last_updated  = now()
    RETURNING tutor_id
  )
  SELECT
    (SELECT COUNT(*)::int FROM flipped),
    (SELECT COUNT(*)::int FROM balance_upsert),
    (SELECT COALESCE(SUM(amount_ttd), 0) FROM flipped)
  INTO v_lines_flipped, v_tutors_updated, v_total_amount;

  RAISE NOTICE 'flip_owed_to_release_ready: cutoff=% today=% lines=% tutors=% total=%',
    v_cutoff, v_today, v_lines_flipped, v_tutors_updated, v_total_amount;

  RETURN jsonb_build_object(
    'cutoff',           v_cutoff,
    'grace_hours',      p_grace_hours,
    'lines_flipped',    v_lines_flipped,
    'tutors_updated',   v_tutors_updated,
    'total_amount_ttd', v_total_amount
  );
END;
$$;

COMMIT;

-- ============================================================
-- VERIFICATION (commented)
-- ============================================================
-- Course fees still held, and when each will release:
--
-- SELECT pl.id, pl.amount_ttd, g.name, g.end_date
-- FROM payout_ledger pl
-- JOIN subscription_payments sp ON sp.id = pl.subscription_payment_id
-- JOIN groups g ON g.id = sp.group_id
-- WHERE pl.status = 'owed' AND sp.type = 'course_fee'
-- ORDER BY g.end_date;
