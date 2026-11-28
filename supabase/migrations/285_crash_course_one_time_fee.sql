-- 285: Crash courses — a one-time class fee (Product Sprint, Nov 2026, part 2)
--
-- A crash course is a class with ONE price for the whole course, paid once when
-- the student joins and never charged again (TT$200 for a revision week,
-- TT$2,000 for a full-year course). It is a pricing model of its own, not a
-- monthly class with one cycle:
--
--   groups.pricing_model      'ONE_TIME'   price in groups.price_per_course,
--                                          course ends on groups.end_date
--   group_enrollments
--     .billing_provider       'one_time'   paid once by Stripe PaymentIntent;
--                                          the self-billing cron must never
--                                          remind, grace or suspend it
--   subscription_payments
--     .type                   'course_fee' the single payment for the course
--
-- Additive and idempotent. No row is changed.
--
-- WHY THE VALUE LISTS ARE APPENDED, NOT REWRITTEN
-- subscription_payments.type and group_enrollments.billing_provider have been
-- rewritten from hand-copied lists several times (203 broke live inserts that
-- way, see 204), and other sprint branches may extend them in parallel. So,
-- like 280 does for notifications.type, this reads each LIVE constraint and
-- adds its values to whatever is already there. Re-running it is a no-op.
--
-- What the app does without this migration: creating a crash course fails
-- (groups_pricing_model_check) and POST /api/groups answers with a clear error
-- instead of silently saving a FREE class. Nothing else reads the new values
-- until a crash course exists.

create or replace function pg_temp.crash_course_append_check(
  p_table regclass,
  p_conname text,
  p_column text,
  p_values text[]
) returns void
language plpgsql
as $$
declare
  v_def   text;
  v_vals  text[];
  v_v     text;
  v_list  text;
  v_added boolean := false;
begin
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = p_conname
     and c.conrelid = p_table;

  if v_def is null then
    raise notice '285: % not found on %; nothing to extend', p_conname, p_table;
    return;
  end if;

  select coalesce(array_agg(m[1]), '{}') into v_vals
    from regexp_matches(v_def, '''([^'']+)''', 'g') as m;

  foreach v_v in array p_values loop
    if not (v_v = any(v_vals)) then
      v_vals := v_vals || v_v;
      v_added := true;
    end if;
  end loop;

  if not v_added then
    return; -- already there: re-run
  end if;

  select string_agg(quote_literal(t), ', ') into v_list from unnest(v_vals) as t;

  execute format('alter table %s drop constraint %I', p_table, p_conname);
  -- Validated: the change only widens the list, so every existing row passes.
  execute format(
    'alter table %s add constraint %I check (%I in (%s))',
    p_table, p_conname, p_column, v_list
  );
end;
$$;

-- 1. The pricing model. Live name checked on staging: groups_pricing_model_check
--    (inline CHECK from 094/160, auto-named).
select pg_temp.crash_course_append_check(
  'public.groups'::regclass, 'groups_pricing_model_check', 'pricing_model', array['ONE_TIME']);

-- 2. How a course enrolment is billed: once. Keeps it out of every reminder,
--    grace and suspension task in /api/cron/process-subscriptions.
select pg_temp.crash_course_append_check(
  'public.group_enrollments'::regclass, 'group_enrollments_billing_provider_check',
  'billing_provider', array['one_time']);

-- 3. The payment row. flip_owed_to_release_ready (migration 286) holds the
--    tutor's share of a 'course_fee' until the course has ended.
select pg_temp.crash_course_append_check(
  'public.subscription_payments'::regclass, 'subscription_payments_type_check',
  'type', array['course_fee']);

-- 4. Notification types for the course-ended and course-refunded notices.
--    Without them those in-app rows are refused (nothing else breaks).
--    NOT VALID kept, as 280 left it.
do $$
declare
  v_def   text;
  v_types text[];
  v_new   text[] := array['course_ended', 'course_fee_refunded'];
  v_t     text;
  v_list  text;
  v_added boolean := false;
begin
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = 'notifications_type_check'
     and c.conrelid = 'public.notifications'::regclass;

  if v_def is null then
    raise notice '285: notifications_type_check not found; nothing to extend';
    return;
  end if;

  select coalesce(array_agg(m[1]), '{}') into v_types
    from regexp_matches(v_def, '''([^'']+)''', 'g') as m;

  foreach v_t in array v_new loop
    if not (v_t = any(v_types)) then
      v_types := v_types || v_t;
      v_added := true;
    end if;
  end loop;

  if not v_added then
    return;
  end if;

  select string_agg(quote_literal(t), ', ') into v_list from unnest(v_types) as t;

  execute 'alter table public.notifications drop constraint notifications_type_check';
  execute format(
    'alter table public.notifications add constraint notifications_type_check check (type in (%s)) not valid',
    v_list
  );
end;
$$;

-- 5. A crash course always has a price and an end date. The end date is what
--    access, completion and the tutor's payout all hang on, so a course without
--    one would be paid for and then never end. POST /api/groups already refuses
--    both; this makes it true for every writer. NOT VALID: no existing row can
--    be ONE_TIME, and it must not scan the table to prove it.
alter table public.groups
  drop constraint if exists groups_one_time_needs_price_and_end;
alter table public.groups
  add constraint groups_one_time_needs_price_and_end
  check (
    pricing_model is distinct from 'ONE_TIME'
    or (end_date is not null and coalesce(price_per_course, 0) > 0)
  ) not valid;

-- ============================================================
-- VERIFICATION (commented)
-- ============================================================
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--  where conname in ('groups_pricing_model_check',
--                    'group_enrollments_billing_provider_check',
--                    'subscription_payments_type_check',
--                    'groups_one_time_needs_price_and_end');
