-- =====================================================================
-- MIGRATION 301: free scholarship enrolments + the scholarship notice
-- =====================================================================
--
-- 1. group_enrollments.billing_provider gains 'scholarship'.
--    A scholarship set to TT$0 for every payment must not go through Stripe
--    at all (the processing-fee gross-up turns a TT$0 base into a TT$2.12
--    charge). Checkout writes such a place directly as ACTIVE, payment_status
--    'FREE', billing_provider 'scholarship', with no next_payment_due_at — so
--    the process-subscriptions cron never reminds, graces or suspends it
--    (tasks 4–6 select on next_payment_due_at / GRACE).
--
-- 2. notifications.type gains 'scholarship_granted' (student and parents are
--    told when a teacher gives a scholarship).
--
-- Both constraints are APPENDED to from their live definitions, never
-- rewritten from a hand-copied list (see 280): other branches add values.
-- =====================================================================

do $$
declare
  v_def   text;
  v_vals  text[];
  v_list  text;
begin
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = 'group_enrollments_billing_provider_check'
     and c.conrelid = 'public.group_enrollments'::regclass;

  if v_def is null then
    raise notice '301: group_enrollments_billing_provider_check not found; nothing to extend';
  else
    select coalesce(array_agg(m[1]), '{}') into v_vals
      from regexp_matches(v_def, '''([^'']+)''', 'g') as m;
    if not ('scholarship' = any(v_vals)) then
      v_vals := v_vals || 'scholarship'::text;
      select string_agg(quote_literal(t), ', ') into v_list from unnest(v_vals) as t;
      execute 'alter table public.group_enrollments drop constraint group_enrollments_billing_provider_check';
      execute format(
        'alter table public.group_enrollments add constraint group_enrollments_billing_provider_check check (billing_provider in (%s))',
        v_list
      );
    end if;
  end if;
end;
$$;

do $$
declare
  v_def   text;
  v_types text[];
  v_list  text;
begin
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = 'notifications_type_check'
     and c.conrelid = 'public.notifications'::regclass;

  if v_def is null then
    raise notice '301: notifications_type_check not found; nothing to extend';
    return;
  end if;

  select coalesce(array_agg(m[1]), '{}') into v_types
    from regexp_matches(v_def, '''([^'']+)''', 'g') as m;

  if 'scholarship_granted' = any(v_types) then
    return;
  end if;
  v_types := v_types || 'scholarship_granted'::text;

  select string_agg(quote_literal(t), ', ') into v_list from unnest(v_types) as t;

  execute 'alter table public.notifications drop constraint notifications_type_check';
  execute format(
    'alter table public.notifications add constraint notifications_type_check check (type in (%s)) not valid',
    v_list
  );
end;
$$;
