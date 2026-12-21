-- =====================================================
-- 340: allow notifications.type = 'commission_changed'
-- =====================================================
-- Tutors are told when an admin changes their commission rate, per tutor or
-- platform-wide (lib/server/commissionNotify.ts, called from
-- app/api/admin/tutor-commissions/*). notifications.type is CHECK-constrained,
-- so a new type is rejected until it is listed. Until this runs the code falls
-- back to 'payout_released', so nothing is lost; this just gives the notice its
-- own type.
--
-- Extend-in-place, like 301: read the live constraint, add the one value, put
-- it back NOT VALID. Never rewrites the list from a copy that may be stale.
-- Idempotent.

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
    raise notice '340: notifications_type_check not found; nothing to extend';
    return;
  end if;

  select coalesce(array_agg(m[1]), '{}') into v_types
    from regexp_matches(v_def, '''([^'']+)''', 'g') as m;

  if 'commission_changed' = any(v_types) then
    return;
  end if;
  v_types := v_types || 'commission_changed'::text;

  select string_agg(quote_literal(t), ', ') into v_list from unnest(v_types) as t;

  execute 'alter table public.notifications drop constraint notifications_type_check';
  execute format(
    'alter table public.notifications add constraint notifications_type_check check (type in (%s)) not valid',
    v_list
  );
end;
$$;
