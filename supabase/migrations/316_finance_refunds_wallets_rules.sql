-- =====================================================================
-- 316: Finance (new) — step 3 of 5: refunds, holds, wallets, rules.
-- Runs after 315.
-- =====================================================================
--   fin_payout_rules     one row: pay-by days (14, read only in the app),
--                        who carries a student discount, and what happens
--                        to a refund after the tutor was already paid.
--   fin_tutor_settings   + payout schedule, minimum payout, who put a hold on
--                        and when (on_hold / on_hold_reason exist since 314).
--   fin_payment_lines    + refunded_ttd        student money refunded
--                        + refunded_class_ttd  the class-price part of it
--                        + refund_reduction_ttd tutor pay removed from the
--                                              open line by refunds
--   fin_refunds          every refund attempt, done or failed, and what
--                        happened to the tutor's money.
--
--   fin_record_refund(p, actor_id, actor_email) writes a refund and its
--   effect on the line in one transaction, re-checking the line under lock.
--
-- Holds: a held tutor keeps earning, but nothing can be paid to them. The
-- database refuses a new prepared payout for a held tutor, and mark-as-sent
-- skips their prepared payouts until the hold is released.
--
-- Paid lines still never change their money; a refund after payout becomes
-- an advance (taken off the next payout) or is absorbed by iTutor.
--
-- Service role only. Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------
create table if not exists public.fin_payout_rules (
  id                   smallint primary key default 1 check (id = 1),
  pay_by_days          integer not null default 14,
  discount_carrier     text not null default 'itutor' check (discount_carrier in ('itutor', 'tutor')),
  refund_after_payout  text not null default 'advance' check (refund_after_payout in ('advance', 'absorb')),
  updated_by           uuid references public.profiles(id) on delete set null,
  updated_at           timestamptz not null default now()
);
insert into public.fin_payout_rules (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Tutor settings
-- ---------------------------------------------------------------------
alter table public.fin_tutor_settings
  add column if not exists payout_schedule    text not null default 'on_due_date',
  add column if not exists minimum_payout_ttd numeric(12,2) not null default 0,
  add column if not exists on_hold_since      timestamptz,
  add column if not exists on_hold_by         uuid references public.profiles(id) on delete set null;

alter table public.fin_tutor_settings drop constraint if exists fin_tutor_settings_schedule_check;
alter table public.fin_tutor_settings
  add constraint fin_tutor_settings_schedule_check
  check (payout_schedule in ('on_due_date', 'weekly_friday', 'monthly_first', 'manual'));
alter table public.fin_tutor_settings drop constraint if exists fin_tutor_settings_minimum_check;
alter table public.fin_tutor_settings
  add constraint fin_tutor_settings_minimum_check check (minimum_payout_ttd >= 0);
alter table public.fin_tutor_settings drop constraint if exists fin_tutor_settings_hold_reason_check;
alter table public.fin_tutor_settings
  add constraint fin_tutor_settings_hold_reason_check
  check (not on_hold or length(coalesce(trim(on_hold_reason), '')) > 0);

-- ---------------------------------------------------------------------
-- Payment lines: refunds
-- ---------------------------------------------------------------------
alter table public.fin_payment_lines
  add column if not exists refunded_ttd         numeric(12,2) not null default 0,
  add column if not exists refunded_class_ttd   numeric(12,2) not null default 0,
  add column if not exists refund_reduction_ttd numeric(12,2) not null default 0;

-- ---------------------------------------------------------------------
-- Refunds
-- ---------------------------------------------------------------------
create table if not exists public.fin_refunds (
  id                   uuid primary key,
  stripe_refund_id     text unique,
  stripe_invoice_id    text not null,
  line_id              uuid references public.fin_payment_lines(id) on delete set null,
  payout_id            uuid references public.fin_payouts(id) on delete set null,
  student_id           uuid references public.profiles(id) on delete set null,
  tutor_id             uuid references public.profiles(id) on delete set null,
  class_name           text,
  amount_ttd           numeric(12,2) not null check (amount_ttd > 0),
  reason               text not null,
  -- succeeded / pending = done (green); failed = grey
  status               text not null check (status in ('succeeded', 'pending', 'failed')),
  failure_message      text,
  -- invoice: from a payment history; payout_cancel: "cancel by refunding"
  source               text not null default 'invoice' check (source in ('invoice', 'payout_cancel')),
  -- What happened to the tutor's money.
  --   none | line_reduced | line_removed | advance | absorbed
  --   | reduced_and_advance | reduced_and_absorbed | needs_review
  tutor_effect         text not null default 'none',
  rule_applied         text check (rule_applied is null or rule_applied in ('advance', 'absorb')),
  tutor_share_ttd      numeric(12,2) not null default 0,
  open_reduction_ttd   numeric(12,2) not null default 0,
  advance_ttd          numeric(12,2) not null default 0,
  absorbed_ttd         numeric(12,2) not null default 0,
  note                 text,
  created_by           uuid references public.profiles(id) on delete set null,
  actor_email          text,
  created_at           timestamptz not null default now()
);
create index if not exists fin_refunds_created_idx on public.fin_refunds (created_at desc);
create index if not exists fin_refunds_invoice_idx on public.fin_refunds (stripe_invoice_id);

alter table public.fin_payout_rules enable row level security;
alter table public.fin_refunds      enable row level security;
revoke all on public.fin_payout_rules, public.fin_refunds from anon, authenticated;

-- ---------------------------------------------------------------------
-- Line guard: allow a refund (and only a refund) to lower an open line.
-- fin_record_refund switches fin.refund_adjust on for its own transaction.
-- ---------------------------------------------------------------------
create or replace function public.fin_payment_lines_freeze_paid()
returns trigger
language plpgsql
as $$
begin
  if current_setting('fin.refund_adjust', true) = 'on' then
    if new.class_price_ttd         is distinct from old.class_price_ttd
    or new.commission_rate_percent is distinct from old.commission_rate_percent
    or new.commission_ttd          is distinct from old.commission_ttd
    or new.student_paid_ttd        is distinct from old.student_paid_ttd
    or new.allocated_ttd           is distinct from old.allocated_ttd
    or new.paid_ttd                is distinct from old.paid_ttd
    or new.tutor_id                is distinct from old.tutor_id then
      raise exception 'fin_payment_lines %: a refund may only lower the open tutor amount', old.id;
    end if;
    if old.payout_status = 'paid' and (
         new.tutor_amount_ttd is distinct from old.tutor_amount_ttd
      or new.payout_status    is distinct from old.payout_status) then
      raise exception 'fin_payment_lines %: a paid line can never be changed', old.id;
    end if;
    if new.tutor_amount_ttd > old.tutor_amount_ttd or new.tutor_amount_ttd < old.allocated_ttd then
      raise exception 'fin_payment_lines %: a refund cannot touch money already in a payout', old.id;
    end if;
    return new;
  end if;

  -- A paid line never changes again.
  if old.payout_status = 'paid' and (
       new.payout_status   is distinct from old.payout_status
    or new.allocated_ttd   is distinct from old.allocated_ttd
    or new.paid_ttd        is distinct from old.paid_ttd
    or new.tutor_id        is distinct from old.tutor_id
  ) then
    raise exception 'fin_payment_lines %: a paid line can never be changed', old.id;
  end if;

  -- Amounts are frozen once any part of the line is in a payout.
  if (old.payout_status in ('in_batch', 'paid') or old.allocated_ttd > 0 or old.paid_ttd > 0) and (
       new.class_price_ttd         is distinct from old.class_price_ttd
    or new.commission_rate_percent is distinct from old.commission_rate_percent
    or new.commission_ttd          is distinct from old.commission_ttd
    or new.tutor_amount_ttd        is distinct from old.tutor_amount_ttd
    or new.student_paid_ttd        is distinct from old.student_paid_ttd
  ) then
    raise exception 'fin_payment_lines %: amounts are frozen once a line is in a payout', old.id;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Holds: no new prepared payout for a held tutor.
-- (A payout recorded as already made elsewhere is a fact, not a payment
-- from here, so it is still allowed.)
-- ---------------------------------------------------------------------
create or replace function public.fin_payouts_hold_guard()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'prepared' and exists (
    select 1 from public.fin_tutor_settings s where s.tutor_id = new.tutor_id and s.on_hold
  ) then
    raise exception 'This tutor is on hold. Release the hold before paying them.';
  end if;
  return new;
end;
$$;

drop trigger if exists fin_payouts_hold_guard on public.fin_payouts;
create trigger fin_payouts_hold_guard
  before insert on public.fin_payouts
  for each row execute function public.fin_payouts_hold_guard();

-- Same as 315, except prepared payouts of held tutors are skipped.
create or replace function public.fin_mark_payouts_sent(
  p_payout_ids uuid[], p_paid_on date, p_actor_id uuid, p_actor_email text
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  r fin_payouts%rowtype;
  n integer := 0;
  v_batches uuid[] := '{}';
  v_batch uuid;
begin
  for r in
    select * from fin_payouts p
     where p.id = any(p_payout_ids) and p.status = 'prepared'
       and not exists (select 1 from fin_tutor_settings s where s.tutor_id = p.tutor_id and s.on_hold)
     order by p.id
       for update of p
  loop
    perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || r.tutor_id::text, 0));

    update fin_payouts
       set status = 'sent', sent_at = now(), sent_by = p_actor_id, paid_at = now(),
           paid_on = coalesce(p_paid_on, (now() at time zone 'America/Port_of_Spain')::date)
     where id = r.id;

    update fin_payment_lines li
       set paid_ttd      = li.paid_ttd + al.amount_ttd,
           payout_status = fin_line_status(li.tutor_amount_ttd, li.allocated_ttd, li.paid_ttd + al.amount_ttd),
           paid_out_at   = case
                             when fin_line_status(li.tutor_amount_ttd, li.allocated_ttd, li.paid_ttd + al.amount_ttd) = 'paid'
                             then now() else li.paid_out_at end
      from fin_payout_allocations al
     where al.payout_id = r.id and al.line_id = li.id;

    if r.advance_created_ttd > 0 then
      insert into fin_tutor_advances (tutor_id, amount_ttd, source, source_id, note, created_by)
      values (r.tutor_id, r.advance_created_ttd, 'payout_overpaid', r.id, 'Paid more than was owed', p_actor_id)
      on conflict do nothing;
    end if;

    insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after)
    values (p_actor_id, p_actor_email, 'payout.mark_sent', 'payout', r.id::text,
            jsonb_build_object('status', 'prepared'),
            jsonb_build_object('status', 'sent', 'tutor_id', r.tutor_id, 'amount_ttd', r.amount_ttd,
                               'paid_on', coalesce(p_paid_on, (now() at time zone 'America/Port_of_Spain')::date),
                               'batch_id', r.batch_id));

    if r.batch_id is not null and not (r.batch_id = any(v_batches)) then
      v_batches := v_batches || r.batch_id;
    end if;
    n := n + 1;
  end loop;

  foreach v_batch in array v_batches loop
    perform fin_refresh_batch_status(v_batch);
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- Record a refund (done or failed) and its effect on the tutor's money.
--
-- p = {
--   refund: { id, stripe_refund_id, stripe_invoice_id, line_id, payout_id,
--             student_id, tutor_id, class_name, amount_ttd, reason, status,
--             failure_message, source, tutor_effect, rule_applied,
--             tutor_share_ttd, open_reduction_ttd, advance_ttd, absorbed_ttd, note },
--   line:   { id, expected_tutor_amount_ttd, expected_allocated_ttd,
--             expected_paid_ttd, new_tutor_amount_ttd, refunded_class_ttd } | null,
--   activity: [{ action, entity_type, entity_id, before, after, note }]
-- }
-- ---------------------------------------------------------------------
create or replace function public.fin_record_refund(p jsonb, p_actor_id uuid, p_actor_email text)
returns void
language plpgsql
set search_path = public
as $$
declare
  r      jsonb := p->'refund';
  ln     jsonb := p->'line';
  e      jsonb;
  l      fin_payment_lines%rowtype;
  v_newt numeric;
  v_status text;
begin
  if ln is not null and jsonb_typeof(ln) = 'object' then
    select * into l from fin_payment_lines where id = (ln->>'id')::uuid for update;
    if not found then
      raise exception 'Payment line % no longer exists', ln->>'id';
    end if;
    if l.tutor_id is not null then
      perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || l.tutor_id::text, 0));
    end if;
    if l.tutor_amount_ttd <> (ln->>'expected_tutor_amount_ttd')::numeric
       or l.allocated_ttd <> (ln->>'expected_allocated_ttd')::numeric
       or l.paid_ttd      <> (ln->>'expected_paid_ttd')::numeric then
      raise exception 'The tutor''s line changed while refunding. Reload and check it.';
    end if;
    if l.allocated_ttd > l.paid_ttd then
      raise exception 'This line is in a prepared payout. Cancel that payout first.';
    end if;

    v_newt := (ln->>'new_tutor_amount_ttd')::numeric;
    if v_newt > l.tutor_amount_ttd or v_newt < l.paid_ttd then
      raise exception 'Refund would change money already paid to the tutor';
    end if;
    v_status := case
      when l.payout_status = 'paid' then 'paid'
      when v_newt = 0 and l.paid_ttd = 0 then 'cancelled'
      else fin_line_status(v_newt, l.allocated_ttd, l.paid_ttd)
    end;

    perform set_config('fin.refund_adjust', 'on', true);
    update fin_payment_lines
       set tutor_amount_ttd     = v_newt,
           payout_status        = v_status,
           paid_out_at          = case when v_status = 'paid' and l.payout_status <> 'paid' then now() else paid_out_at end,
           refunded_ttd         = refunded_ttd + (r->>'amount_ttd')::numeric,
           refunded_class_ttd   = refunded_class_ttd + coalesce((ln->>'refunded_class_ttd')::numeric, 0),
           refund_reduction_ttd = refund_reduction_ttd + (l.tutor_amount_ttd - v_newt)
     where id = l.id;
    perform set_config('fin.refund_adjust', 'off', true);
  end if;

  if r->>'status' <> 'failed' and coalesce((r->>'advance_ttd')::numeric, 0) > 0 then
    insert into fin_tutor_advances (tutor_id, amount_ttd, source, source_id, note, created_by)
    values ((r->>'tutor_id')::uuid, (r->>'advance_ttd')::numeric, 'refund_after_payout',
            (r->>'id')::uuid, 'Refund after the tutor was paid', p_actor_id);
  end if;

  insert into fin_refunds (
    id, stripe_refund_id, stripe_invoice_id, line_id, payout_id, student_id, tutor_id,
    class_name, amount_ttd, reason, status, failure_message, source, tutor_effect,
    rule_applied, tutor_share_ttd, open_reduction_ttd, advance_ttd, absorbed_ttd, note,
    created_by, actor_email
  ) values (
    (r->>'id')::uuid,
    nullif(r->>'stripe_refund_id', ''),
    r->>'stripe_invoice_id',
    nullif(r->>'line_id', '')::uuid,
    nullif(r->>'payout_id', '')::uuid,
    nullif(r->>'student_id', '')::uuid,
    nullif(r->>'tutor_id', '')::uuid,
    r->>'class_name',
    (r->>'amount_ttd')::numeric,
    r->>'reason',
    r->>'status',
    r->>'failure_message',
    coalesce(r->>'source', 'invoice'),
    coalesce(r->>'tutor_effect', 'none'),
    nullif(r->>'rule_applied', ''),
    coalesce((r->>'tutor_share_ttd')::numeric, 0),
    coalesce((r->>'open_reduction_ttd')::numeric, 0),
    coalesce((r->>'advance_ttd')::numeric, 0),
    coalesce((r->>'absorbed_ttd')::numeric, 0),
    r->>'note',
    p_actor_id,
    p_actor_email
  );

  for e in select * from jsonb_array_elements(coalesce(p->'activity', '[]'::jsonb)) loop
    insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after, note)
    values (p_actor_id, p_actor_email, e->>'action', e->>'entity_type', e->>'entity_id',
            e->'before', e->'after', e->>'note');
  end loop;
end;
$$;

revoke all on function public.fin_record_refund(jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.fin_record_refund(jsonb, uuid, text) to service_role;
revoke all on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) from public, anon, authenticated;
grant execute on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) to service_role;

commit;
