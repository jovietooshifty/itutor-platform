-- 344: a class with a paying student cannot be archived
--
-- Until now each way of archiving a class had its own check, and most had none:
--   tutor "Archive" button        blocked subscriptions, not one-time or cash payments
--   admin archive                 no payment check
--   daily keep-active job         no payment check (the 30- and 90-day rules)
--   DELETE /api/classes/[id]      no check in the route; the archive_class RPC unknown
--   /classes/manage page          wrote straight to the table from the browser
-- This puts ONE rule in the database, on the groups table, so no route, job or
-- browser write can skip it. The app also asks the same question up front
-- (class_paying_students) so it can show a clear message instead of a raw error.
--
-- "Paying student" (agreed 2026-12-17) is anyone with:
--   subscription        an ACTIVE, GRACE or SUSPENDED subscription (not a free seat)
--   payment_in_progress a PENDING_PAYMENT enrolment that has not timed out; a card
--                       checkout that has not expired; or a cash hold (it has no timer)
--   cash_undelivered    a cash payment, received, for teaching not yet delivered
--   one_time_undelivered a one-time (single session) payment for teaching not yet delivered
-- "Not yet delivered" = the paid period has not ended, or (no period) the class
-- still has a future session, or has not run a single session yet.
--
-- NOT counted: secure-spot pre-orders. Archiving already refunds those
-- (refundSecuredSpotsForClass) and they are meant to be refundable. The daily job
-- skips classes holding them, because it has no refund step.
--
-- Only the archive TRANSITION is blocked. Reactivating, or editing a class that
-- is already archived, is untouched. Permanent delete is checked in the routes
-- (a delete here would also block account-deletion cascades with an opaque error).
--
-- Idempotent. Service role (and the trigger) only.

create or replace function public.class_paying_students(p_group uuid)
returns table (student_id uuid, reason text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with upcoming as (
    select exists (
      select 1
        from group_sessions gs
        join group_session_occurrences o on o.group_session_id = gs.id
       where gs.group_id = p_group
         and coalesce(o.status, '') <> 'cancelled'
         and o.cancelled_at is null
         and o.scheduled_start_at > now()
    ) as yes
  ),
  ran as (
    select exists (
      select 1
        from group_sessions gs
        join group_session_occurrences o on o.group_session_id = gs.id
       where gs.group_id = p_group
         and coalesce(o.status, '') <> 'cancelled'
         and o.cancelled_at is null
         and o.scheduled_start_at <= now()
    ) as yes
  )
  -- 1. a subscription that is live (or about to lapse, or suspended)
  select e.student_id, 'subscription'::text
    from group_enrollments e
   where e.group_id = p_group
     and e.enrollment_type = 'SUBSCRIPTION'
     and e.status in ('ACTIVE', 'GRACE', 'SUSPENDED')
     and e.payment_status is distinct from 'FREE'
     and e.billing_provider is distinct from 'one_time'

  union

  -- 1b. a paid crash-course place (billing_provider 'one_time'). Reported on its
  --     own because the tutor's archive is how a crash course is CANCELLED, and it
  --     refunds these places in full (lib/payments/courseFeeRefund.ts). So the
  --     trigger below ignores this reason, and the tutor routes ignore it. Admin
  --     archive, permanent delete and the daily job do not refund, so for them it blocks.
  select e.student_id, 'crash_course_place'::text
    from group_enrollments e
   where e.group_id = p_group
     and e.status in ('ACTIVE', 'GRACE', 'SUSPENDED')
     and e.payment_status is distinct from 'FREE'
     and e.billing_provider = 'one_time'

  union

  -- 2a. an enrolment waiting for payment: a timed checkout that has not expired,
  --     or a cash hold, which deliberately has no timer
  select e.student_id, 'payment_in_progress'::text
    from group_enrollments e
   where e.group_id = p_group
     and e.status = 'PENDING_PAYMENT'
     and (e.pending_payment_expires_at is null or e.pending_payment_expires_at > now())

  union

  -- 2b. a card checkout that is still open
  select sp.student_id, 'payment_in_progress'::text
    from subscription_payments sp
   where sp.group_id = p_group
     and sp.status = 'PENDING'
     and sp.voided_at is null
     and sp.waived_at is null
     and coalesce(sp.payment_method, 'card') <> 'cash'
     and coalesce(sp.checkout_expires_at, sp.created_at + interval '1 day') > now()

  union

  -- 3. cash or one-time money taken for teaching that has not happened yet
  select sp.student_id,
         case when sp.payment_method = 'cash' then 'cash_undelivered' else 'one_time_undelivered' end
    from subscription_payments sp
    left join group_enrollments e on e.id = sp.enrollment_id
   where sp.group_id = p_group
     and sp.status in ('PAID', 'PARTIALLY_REFUNDED')
     and sp.voided_at is null
     and sp.waived_at is null
     and (sp.payment_method = 'cash' or e.enrollment_type = 'SINGLE_SESSION')
     and case
           when sp.period_end is not null then sp.period_end > now()
           else (select yes from upcoming) or not (select yes from ran)
         end;
$$;

-- Batch form for the daily job: which of these classes have a paying student?
create or replace function public.class_ids_with_paying_students(p_groups uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select g.id
    from unnest(p_groups) as g(id)
   where exists (select 1 from public.class_paying_students(g.id));
$$;

create or replace function public.groups_block_archive_with_paying_students()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if (new.archived_at is not null and old.archived_at is null)
     or (lower(coalesce(new.status, '')) = 'archived' and lower(coalesce(old.status, '')) <> 'archived') then
    select count(distinct s.student_id) into v_count
      from public.class_paying_students(new.id) s
     where s.reason <> 'crash_course_place';
    if v_count > 0 then
      -- The message is matched by the app (lib/server/classPayingStudents.ts).
      raise exception 'class_has_paying_students' using detail = v_count::text;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_groups_block_archive_with_paying_students on public.groups;
create trigger trg_groups_block_archive_with_paying_students
  before update of archived_at, status on public.groups
  for each row execute function public.groups_block_archive_with_paying_students();

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.class_paying_students(uuid)',
    'public.class_ids_with_paying_students(uuid[])',
    'public.groups_block_archive_with_paying_students()'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
