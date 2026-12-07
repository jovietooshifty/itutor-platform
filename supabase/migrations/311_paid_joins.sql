-- =====================================================================
-- 311: the paid-join record
-- =====================================================================
-- Marketing Admin Account Spec, "Growth dashboard" and "Attribution links".
-- One row per student per class, made on the class's first successful
-- payment. The growth dashboard (5,000 confirmed joins in 90 days) and the
-- paid joins per link both read it.
--
-- Decided rules (spec, confirmed 5 Dec 2026):
--   * A paid join = a student's FIRST successful payment for a class: card,
--     cash or credits. Two classes count twice; a renewal, a duplicate payment
--     or a reactivation of the same class adds nothing. Waived and voided
--     payments are not paid.
--   * pending   — paid, not yet confirmed or refunded
--     confirmed — payment still PAID, the student attended at least one session
--                 of the class (session_attendance_log), and 14 days have passed
--     refunded  — the joining payment was fully refunded or voided. A partial
--                 refund leaves the join alone. If the student later pays for
--                 the class again, the join comes back as a new pending join.
--   * Source, fixed when the join is made so later clicks cannot change it:
--       1. checkout_ref — the attribution link the payer followed, stamped on
--          the payment at checkout (lib/analytics/checkoutRef.ts), if that
--          link is still active and was followed within 90 days;
--       2. otherwise the student's signup link (profiles.first_touch->>'ref'),
--          if it is a known link;
--       3. otherwise none.
--     A parent-paid join therefore has exactly one source: the parent's
--     checkout link, else the student's signup link.
--
-- Also:
--   * confirm_paid_joins()            — run daily by /api/cron/confirm-paid-joins
--   * paid_join_link_stats(since, until) — per-link paid / confirmed joins
--   * a backfill of every existing first payment (source = signup link: no
--     checkout link was ever recorded before this migration).
--
-- Service role only. Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Checkout link on the payment row
-- ---------------------------------------------------------------------
alter table public.subscription_payments
  add column if not exists checkout_ref    text,
  add column if not exists checkout_ref_at timestamptz;

-- ---------------------------------------------------------------------
-- The record
-- ---------------------------------------------------------------------
create table if not exists public.paid_joins (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.profiles(id) on delete cascade,
  group_id          uuid not null references public.groups(id)   on delete cascade,
  payer_id          uuid references public.profiles(id) on delete set null,
  first_payment_id  uuid references public.subscription_payments(id) on delete set null,
  payment_type      text,
  payment_method    text,
  paid_at           timestamptz not null,
  status            text not null default 'pending'
                      check (status in ('pending', 'confirmed', 'refunded')),
  confirmed_at      timestamptz,
  refunded_at       timestamptz,
  source_code       text,
  source_basis      text check (source_basis is null or source_basis in ('checkout', 'signup')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint paid_joins_one_per_student_class unique (student_id, group_id)
);

create index if not exists paid_joins_paid_at_idx     on public.paid_joins (paid_at);
create index if not exists paid_joins_status_idx      on public.paid_joins (status);
create index if not exists paid_joins_source_code_idx on public.paid_joins (source_code);
create index if not exists paid_joins_first_payment_idx on public.paid_joins (first_payment_id);

alter table public.paid_joins enable row level security;
-- No policies: service role only.
revoke all on public.paid_joins from anon, authenticated;

comment on table public.paid_joins is
  'One row per student per class, on the first successful payment (card, cash or credits). '
  'Read by the marketing growth dashboard and the per-link paid joins. Migration 311.';

-- ---------------------------------------------------------------------
-- Source of a new join
-- ---------------------------------------------------------------------
create or replace function public.paid_join_source(
  p_student uuid,
  p_checkout_ref text,
  p_checkout_ref_at timestamptz,
  p_paid_at timestamptz
)
returns table (source_code text, source_basis text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ref text;
begin
  if p_checkout_ref is not null
     and (p_checkout_ref_at is null or p_checkout_ref_at >= p_paid_at - interval '90 days')
     and exists (select 1 from campaign_codes c where c.code = lower(p_checkout_ref) and c.active) then
    return query select lower(p_checkout_ref), 'checkout'::text;
    return;
  end if;

  select lower(p.first_touch->>'ref') into v_ref from profiles p where p.id = p_student;
  if v_ref is not null and exists (select 1 from campaign_codes c where c.code = v_ref) then
    return query select v_ref, 'signup'::text;
    return;
  end if;

  return query select null::text, null::text;
end;
$$;

-- ---------------------------------------------------------------------
-- Triggers on subscription_payments
-- ---------------------------------------------------------------------
create or replace function public.paid_joins_on_payment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_paid_at timestamptz;
  v_src record;
begin
  -- A join is made or revived when a payment becomes PAID.
  if new.status = 'PAID'
     and (tg_op = 'INSERT' or old.status is distinct from 'PAID')
     and new.student_id is not null
     and new.group_id is not null
     and new.waived_at is null
     and new.voided_at is null then

    v_paid_at := coalesce(new.paid_at, now());
    select * into v_src from paid_join_source(new.student_id, new.checkout_ref, new.checkout_ref_at, v_paid_at);

    insert into paid_joins as pj (
      student_id, group_id, payer_id, first_payment_id, payment_type, payment_method,
      paid_at, status, source_code, source_basis
    ) values (
      new.student_id, new.group_id, new.payer_id, new.id, new.type, new.payment_method,
      v_paid_at, 'pending', v_src.source_code, v_src.source_basis
    )
    on conflict (student_id, group_id) do update
      set payer_id         = excluded.payer_id,
          first_payment_id = excluded.first_payment_id,
          payment_type     = excluded.payment_type,
          payment_method   = excluded.payment_method,
          paid_at          = excluded.paid_at,
          status           = 'pending',
          confirmed_at     = null,
          refunded_at      = null,
          source_code      = excluded.source_code,
          source_basis     = excluded.source_basis,
          updated_at       = now()
      -- Only a refunded join comes back; a live one keeps its first payment.
      where pj.status = 'refunded';
  end if;

  -- The joining payment refunded in full, or voided: the join is refunded.
  if tg_op = 'UPDATE'
     and ((new.status = 'REFUNDED' and old.status is distinct from 'REFUNDED')
          or (new.voided_at is not null and old.voided_at is null)) then
    update paid_joins
       set status = 'refunded',
           refunded_at = coalesce(new.refunded_at, now()),
           updated_at = now()
     where first_payment_id = new.id
       and status <> 'refunded';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_paid_joins_on_payment on public.subscription_payments;
create trigger trg_paid_joins_on_payment
  after insert or update of status, voided_at on public.subscription_payments
  for each row execute function public.paid_joins_on_payment();

-- ---------------------------------------------------------------------
-- Daily confirmation
-- ---------------------------------------------------------------------
create or replace function public.confirm_paid_joins()
returns integer
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  with confirmed as (
    update paid_joins pj
       set status = 'confirmed', confirmed_at = now(), updated_at = now()
      from subscription_payments sp
     where pj.status = 'pending'
       and sp.id = pj.first_payment_id
       and sp.status = 'PAID'
       and pj.paid_at <= now() - interval '14 days'
       and exists (
         select 1 from session_attendance_log a
          where a.student_id = pj.student_id
            and a.group_id = pj.group_id
       )
    returning 1
  )
  select count(*)::int from confirmed;
$$;

-- ---------------------------------------------------------------------
-- Per-link paid joins, by when the join was paid. Refunded joins excluded.
-- ---------------------------------------------------------------------
create or replace function public.paid_join_link_stats(
  p_since timestamptz default null,
  p_until timestamptz default null
)
returns table (code text, paid_joins bigint, confirmed bigint, pending bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select pj.source_code,
         count(*) filter (where pj.status <> 'refunded'),
         count(*) filter (where pj.status = 'confirmed'),
         count(*) filter (where pj.status = 'pending')
    from paid_joins pj
    join profiles p on p.id = pj.student_id
   where pj.source_code is not null
     and not coalesce(p.is_dev_account, false)
     and (p_since is null or pj.paid_at >= p_since)
     and (p_until is null or pj.paid_at <  p_until)
   group by pj.source_code;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.paid_join_source(uuid, text, timestamptz, timestamptz)',
    'public.paid_joins_on_payment()',
    'public.confirm_paid_joins()',
    'public.paid_join_link_stats(timestamptz, timestamptz)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Backfill: every existing first successful payment per student and class.
-- No checkout link was ever recorded, so the source is the signup link.
-- ---------------------------------------------------------------------
insert into paid_joins (
  student_id, group_id, payer_id, first_payment_id, payment_type, payment_method,
  paid_at, status, source_code, source_basis
)
select distinct on (sp.student_id, sp.group_id)
       sp.student_id, sp.group_id, sp.payer_id, sp.id, sp.type, sp.payment_method,
       coalesce(sp.paid_at, sp.created_at), 'pending', src.source_code, src.source_basis
  from subscription_payments sp
  join profiles p on p.id = sp.student_id
  join groups g   on g.id = sp.group_id
  cross join lateral paid_join_source(sp.student_id, null, null, coalesce(sp.paid_at, sp.created_at)) src
 where sp.status in ('PAID', 'PARTIALLY_REFUNDED')
   and sp.waived_at is null
   and sp.voided_at is null
 order by sp.student_id, sp.group_id, coalesce(sp.paid_at, sp.created_at), sp.created_at
on conflict (student_id, group_id) do nothing;

select public.confirm_paid_joins();

commit;
