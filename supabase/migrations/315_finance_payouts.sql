-- =====================================================================
-- 315: Finance (new) — step 2 of 5: payouts. Runs after 314.
-- =====================================================================
-- The system never moves money. An admin PREPARES a payout, pays it at the
-- bank by hand, then marks it SENT.
--
--   fin_payouts          status prepared | sent | cancelled
--                        kind   lines | one_off | part | recorded
--   fin_payout_batches   status prepared | partly_sent | sent | cancelled;
--                        the CSV is saved when the batch is made and kept.
--   fin_payout_allocations  how much of each payment line a payout covers.
--                        A part payment can cover part of a line; the rest
--                        stays open with its own due date.
--   fin_payment_lines    + allocated_ttd (in prepared or sent payouts)
--                        + paid_ttd      (in sent payouts)
--   fin_tutor_advances   money a tutor has received ahead of what they
--                        earned. Taken off their next payout. Written when a
--                        payout that paid more than was owed is SENT (and by
--                        later steps, e.g. a refund after the tutor was paid).
--
-- All money changes go through the three functions below, each one
-- transaction with row locks, so a double click or two admins at once can
-- never pay a line twice:
--   fin_commit_payout_plan(plan, actor_id, actor_email)
--   fin_mark_payouts_sent(payout_ids, paid_on, actor_id, actor_email)
--   fin_cancel_payout(payout_id, reason, actor_id, actor_email)
-- Each writes its own activity log rows inside the same transaction.
--
-- Rules the database enforces:
--   - a paid line can never change again;
--   - a line's amounts are frozen once any of it is in a payout;
--   - a sent or cancelled payout can never change again.
--
-- Service role only. Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Payment lines: how much is in payouts
-- ---------------------------------------------------------------------
alter table public.fin_payment_lines
  add column if not exists allocated_ttd numeric(12,2) not null default 0,
  add column if not exists paid_ttd      numeric(12,2) not null default 0;

alter table public.fin_payment_lines drop constraint if exists fin_payment_lines_allocation_check;
alter table public.fin_payment_lines
  add constraint fin_payment_lines_allocation_check
  check (allocated_ttd >= 0 and paid_ttd >= 0 and paid_ttd <= allocated_ttd and allocated_ttd <= tutor_amount_ttd);

-- ---------------------------------------------------------------------
-- Payouts
-- ---------------------------------------------------------------------
alter table public.fin_payouts drop constraint if exists fin_payouts_status_check;
update public.fin_payouts set status = 'prepared' where status = 'pending';
update public.fin_payouts set status = 'sent'     where status = 'paid';
update public.fin_payouts set status = 'cancelled' where status = 'failed';
alter table public.fin_payouts alter column status set default 'prepared';
alter table public.fin_payouts
  add constraint fin_payouts_status_check check (status in ('prepared', 'sent', 'cancelled'));

alter table public.fin_payouts
  add column if not exists kind                text not null default 'lines',
  add column if not exists covers              text,
  add column if not exists method              text,
  add column if not exists paid_on             date,
  add column if not exists lines_total_ttd     numeric(12,2) not null default 0,
  add column if not exists advance_applied_ttd numeric(12,2) not null default 0,
  add column if not exists advance_created_ttd numeric(12,2) not null default 0,
  add column if not exists note                text,
  add column if not exists created_by          uuid references public.profiles(id) on delete set null,
  add column if not exists sent_at             timestamptz,
  add column if not exists sent_by             uuid references public.profiles(id) on delete set null,
  add column if not exists cancelled_at        timestamptz,
  add column if not exists cancelled_by        uuid references public.profiles(id) on delete set null,
  add column if not exists cancel_reason       text;

alter table public.fin_payouts drop constraint if exists fin_payouts_kind_check;
alter table public.fin_payouts
  add constraint fin_payouts_kind_check check (kind in ('lines', 'one_off', 'part', 'recorded'));
alter table public.fin_payouts drop constraint if exists fin_payouts_method_check;
alter table public.fin_payouts
  add constraint fin_payouts_method_check check (
    method is null or method in ('bank_transfer', 'personal_account', 'mercury_wire', 'ramps_logistics', 'cash')
  );
alter table public.fin_payouts drop constraint if exists fin_payouts_money_check;
alter table public.fin_payouts
  add constraint fin_payouts_money_check check (
    lines_total_ttd >= 0 and advance_applied_ttd >= 0 and advance_created_ttd >= 0
    and advance_applied_ttd <= lines_total_ttd
  );

create index if not exists fin_payouts_status_idx  on public.fin_payouts (status, created_at desc);

-- ---------------------------------------------------------------------
-- Batches
-- ---------------------------------------------------------------------
alter table public.fin_payout_batches drop constraint if exists fin_payout_batches_status_check;
update public.fin_payout_batches set status = 'prepared' where status in ('draft', 'exported');
update public.fin_payout_batches set status = 'sent' where status = 'paid';
alter table public.fin_payout_batches alter column status set default 'prepared';
alter table public.fin_payout_batches
  add constraint fin_payout_batches_status_check
  check (status in ('prepared', 'partly_sent', 'sent', 'cancelled'));
alter table public.fin_payout_batches add column if not exists sent_at timestamptz;

-- ---------------------------------------------------------------------
-- Allocations
-- ---------------------------------------------------------------------
create table if not exists public.fin_payout_allocations (
  id          uuid primary key default gen_random_uuid(),
  payout_id   uuid not null references public.fin_payouts(id) on delete restrict,
  line_id     uuid not null references public.fin_payment_lines(id) on delete restrict,
  amount_ttd  numeric(12,2) not null check (amount_ttd > 0),
  created_at  timestamptz not null default now(),
  unique (payout_id, line_id)
);
create index if not exists fin_payout_allocations_line_idx on public.fin_payout_allocations (line_id);

-- ---------------------------------------------------------------------
-- Advances
-- ---------------------------------------------------------------------
create table if not exists public.fin_tutor_advances (
  id           uuid primary key default gen_random_uuid(),
  tutor_id     uuid not null references public.profiles(id) on delete cascade,
  amount_ttd   numeric(12,2) not null check (amount_ttd > 0),
  -- payout_overpaid | refund_after_payout (step 3) | manual
  source       text not null,
  source_id    uuid,
  note         text,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists fin_tutor_advances_tutor_idx on public.fin_tutor_advances (tutor_id);
-- One advance per overpaid payout, even if mark-sent were somehow re-run.
create unique index if not exists fin_tutor_advances_payout_uniq
  on public.fin_tutor_advances (source_id) where source = 'payout_overpaid';

alter table public.fin_payout_allocations enable row level security;
alter table public.fin_tutor_advances     enable row level security;
revoke all on public.fin_payout_allocations, public.fin_tutor_advances from anon, authenticated;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.fin_line_status(p_tutor_amount numeric, p_allocated numeric, p_paid numeric)
returns text
language sql
immutable
as $$
  select case
    when p_paid >= p_tutor_amount and p_tutor_amount > 0 then 'paid'
    when p_allocated >= p_tutor_amount and p_tutor_amount > 0 then 'in_batch'
    else 'scheduled'
  end
$$;

-- Advance still to recover: every advance, less what prepared or sent
-- payouts have already taken off.
create or replace function public.fin_advance_balance(p_tutor uuid)
returns numeric
language sql
stable
as $$
  select coalesce((select sum(amount_ttd) from public.fin_tutor_advances where tutor_id = p_tutor), 0)
       - coalesce((select sum(advance_applied_ttd) from public.fin_payouts
                   where tutor_id = p_tutor and status in ('prepared', 'sent')), 0)
$$;

create or replace function public.fin_refresh_batch_status(p_batch uuid)
returns void
language plpgsql
as $$
declare
  v_prepared int;
  v_sent int;
  v_cancelled int;
  v_status text;
begin
  if p_batch is null then return; end if;
  select count(*) filter (where status = 'prepared'),
         count(*) filter (where status = 'sent'),
         count(*) filter (where status = 'cancelled')
    into v_prepared, v_sent, v_cancelled
    from public.fin_payouts where batch_id = p_batch;

  v_status := case
    when v_prepared = 0 and v_sent = 0 then 'cancelled'
    when v_prepared = 0 then 'sent'
    when v_sent > 0 then 'partly_sent'
    else 'prepared'
  end;

  update public.fin_payout_batches
     set status  = v_status,
         sent_at = case when v_status = 'sent' then coalesce(sent_at, now()) else sent_at end,
         paid_at = case when v_status = 'sent' then coalesce(paid_at, now()) else paid_at end,
         total_ttd = coalesce((select sum(amount_ttd) from public.fin_payouts
                               where batch_id = p_batch and status <> 'cancelled'), 0)
   where id = p_batch;
end;
$$;

-- ---------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------
create or replace function public.fin_payment_lines_freeze_paid()
returns trigger
language plpgsql
as $$
begin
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

create or replace function public.fin_payouts_guard()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('sent', 'cancelled') and (
       new.status              is distinct from old.status
    or new.amount_ttd          is distinct from old.amount_ttd
    or new.tutor_id            is distinct from old.tutor_id
    or new.lines_total_ttd     is distinct from old.lines_total_ttd
    or new.advance_applied_ttd is distinct from old.advance_applied_ttd
    or new.advance_created_ttd is distinct from old.advance_created_ttd
  ) then
    raise exception 'fin_payouts %: a % payout can never be changed', old.id, old.status;
  end if;
  return new;
end;
$$;

drop trigger if exists fin_payouts_guard on public.fin_payouts;
create trigger fin_payouts_guard
  before update on public.fin_payouts
  for each row execute function public.fin_payouts_guard();

-- ---------------------------------------------------------------------
-- Write a plan: a batch (optional), its payouts, their allocations, and the
-- activity rows — all or nothing.
--
-- plan = {
--   batch:       { id, csv_filename, csv_content, total_ttd, payout_count, note } | null,
--   payouts:     [{ id, batch_id, tutor_id, kind, status, amount_ttd, lines_total_ttd,
--                   advance_applied_ttd, advance_created_ttd, line_count, covers,
--                   method, paid_on, note }],
--   allocations: [{ payout_id, line_id, amount_ttd, expected_remaining_ttd }],
--   activity:    [{ action, entity_type, entity_id, before, after, note }]
-- }
-- Every allocation is checked against the line as it is NOW; if anything
-- moved since the admin looked, the whole plan is refused.
-- ---------------------------------------------------------------------
create or replace function public.fin_commit_payout_plan(p_plan jsonb, p_actor_id uuid, p_actor_email text)
returns void
language plpgsql
set search_path = public
as $$
declare
  b        jsonb := p_plan->'batch';
  p        jsonb;
  a        jsonb;
  e        jsonb;
  l        public.fin_payment_lines%rowtype;
  v_tutor  uuid;
  v_amt    numeric;
  v_status text;
  v_applied numeric;
  v_balance numeric;
begin
  -- One admin at a time per tutor.
  for v_tutor in
    select distinct (x->>'tutor_id')::uuid
      from jsonb_array_elements(coalesce(p_plan->'payouts', '[]'::jsonb)) x
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || v_tutor::text, 0));
  end loop;

  if b is not null and jsonb_typeof(b) = 'object' then
    insert into fin_payout_batches (id, status, total_ttd, payout_count, csv_filename, csv_content, note, created_by)
    values (
      (b->>'id')::uuid, 'prepared',
      coalesce((b->>'total_ttd')::numeric, 0),
      coalesce((b->>'payout_count')::int, 0),
      b->>'csv_filename', b->>'csv_content', b->>'note', p_actor_id
    );
  end if;

  for p in select * from jsonb_array_elements(coalesce(p_plan->'payouts', '[]'::jsonb)) loop
    v_applied := coalesce((p->>'advance_applied_ttd')::numeric, 0);
    if v_applied > 0 then
      v_balance := fin_advance_balance((p->>'tutor_id')::uuid);
      if v_applied > v_balance then
        raise exception 'The advance to recover for this tutor changed (now TT$%). Reload and try again.', v_balance;
      end if;
    end if;

    insert into fin_payouts (
      id, batch_id, tutor_id, kind, status, amount_ttd, lines_total_ttd,
      advance_applied_ttd, advance_created_ttd, line_count, covers, method,
      paid_on, note, created_by, sent_at, sent_by, paid_at
    ) values (
      (p->>'id')::uuid,
      nullif(p->>'batch_id', '')::uuid,
      (p->>'tutor_id')::uuid,
      p->>'kind',
      p->>'status',
      (p->>'amount_ttd')::numeric,
      coalesce((p->>'lines_total_ttd')::numeric, 0),
      v_applied,
      coalesce((p->>'advance_created_ttd')::numeric, 0),
      coalesce((p->>'line_count')::int, 0),
      p->>'covers',
      nullif(p->>'method', ''),
      nullif(p->>'paid_on', '')::date,
      p->>'note',
      p_actor_id,
      case when p->>'status' = 'sent' then now() end,
      case when p->>'status' = 'sent' then p_actor_id end,
      case when p->>'status' = 'sent' then now() end
    );

    -- A payout recorded as already sent that paid more than was owed.
    if p->>'status' = 'sent' and coalesce((p->>'advance_created_ttd')::numeric, 0) > 0 then
      insert into fin_tutor_advances (tutor_id, amount_ttd, source, source_id, note, created_by)
      values ((p->>'tutor_id')::uuid, (p->>'advance_created_ttd')::numeric, 'payout_overpaid',
              (p->>'id')::uuid, 'Paid more than was owed', p_actor_id);
    end if;
  end loop;

  for a in select * from jsonb_array_elements(coalesce(p_plan->'allocations', '[]'::jsonb)) loop
    select * into l from fin_payment_lines where id = (a->>'line_id')::uuid for update;
    if not found then
      raise exception 'Payment line % no longer exists. Reload and try again.', a->>'line_id';
    end if;
    v_amt := (a->>'amount_ttd')::numeric;
    if l.tutor_id is null
       or l.payout_status <> 'scheduled'
       or (l.tutor_amount_ttd - l.allocated_ttd) <> (a->>'expected_remaining_ttd')::numeric
       or v_amt <= 0
       or v_amt > (l.tutor_amount_ttd - l.allocated_ttd)
    then
      raise exception 'A payment line changed since you looked at it (%). Reload and try again.', l.id;
    end if;

    select status into v_status from fin_payouts
     where id = (a->>'payout_id')::uuid and tutor_id = l.tutor_id;
    if not found then
      raise exception 'Payout % is not for the tutor of line %', a->>'payout_id', l.id;
    end if;

    insert into fin_payout_allocations (payout_id, line_id, amount_ttd)
    values ((a->>'payout_id')::uuid, l.id, v_amt);

    update fin_payment_lines
       set allocated_ttd = allocated_ttd + v_amt,
           paid_ttd      = paid_ttd + case when v_status = 'sent' then v_amt else 0 end,
           payout_status = fin_line_status(tutor_amount_ttd, allocated_ttd + v_amt,
                             paid_ttd + case when v_status = 'sent' then v_amt else 0 end),
           paid_out_at   = case
                             when fin_line_status(tutor_amount_ttd, allocated_ttd + v_amt,
                                    paid_ttd + case when v_status = 'sent' then v_amt else 0 end) = 'paid'
                             then now() else paid_out_at end
     where id = l.id;
  end loop;

  if b is not null and jsonb_typeof(b) = 'object' then
    perform fin_refresh_batch_status((b->>'id')::uuid);
  end if;

  for e in select * from jsonb_array_elements(coalesce(p_plan->'activity', '[]'::jsonb)) loop
    insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after, note)
    values (p_actor_id, p_actor_email, e->>'action', e->>'entity_type', e->>'entity_id',
            e->'before', e->'after', e->>'note');
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Mark prepared payouts as sent (the admin has paid them at the bank).
-- Returns how many changed. Payouts not 'prepared' are left alone.
-- ---------------------------------------------------------------------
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
    select * from fin_payouts
     where id = any(p_payout_ids) and status = 'prepared'
     order by id
       for update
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
-- Cancel a prepared payout: its lines go back to open.
-- ---------------------------------------------------------------------
create or replace function public.fin_cancel_payout(
  p_payout_id uuid, p_reason text, p_actor_id uuid, p_actor_email text
)
returns void
language plpgsql
set search_path = public
as $$
declare
  r fin_payouts%rowtype;
begin
  select * into r from fin_payouts where id = p_payout_id for update;
  if not found then
    raise exception 'Payout % not found', p_payout_id;
  end if;
  if r.status <> 'prepared' then
    raise exception 'Only a prepared payout can be cancelled (this one is %)', r.status;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || r.tutor_id::text, 0));

  update fin_payment_lines li
     set allocated_ttd = li.allocated_ttd - al.amount_ttd,
         payout_status = fin_line_status(li.tutor_amount_ttd, li.allocated_ttd - al.amount_ttd, li.paid_ttd)
    from fin_payout_allocations al
   where al.payout_id = r.id and al.line_id = li.id;

  update fin_payouts
     set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id, cancel_reason = p_reason
   where id = r.id;

  perform fin_refresh_batch_status(r.batch_id);

  insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after, note)
  values (p_actor_id, p_actor_email, 'payout.cancel', 'payout', r.id::text,
          jsonb_build_object('status', 'prepared', 'amount_ttd', r.amount_ttd, 'tutor_id', r.tutor_id),
          jsonb_build_object('status', 'cancelled', 'lines_returned', r.line_count),
          p_reason);
end;
$$;

-- Only the server (service role) may call these.
revoke all on function public.fin_commit_payout_plan(jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_cancel_payout(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_refresh_batch_status(uuid) from public, anon, authenticated;
revoke all on function public.fin_advance_balance(uuid) from public, anon, authenticated;
grant execute on function public.fin_commit_payout_plan(jsonb, uuid, text) to service_role;
grant execute on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) to service_role;
grant execute on function public.fin_cancel_payout(uuid, text, uuid, text) to service_role;
grant execute on function public.fin_refresh_batch_status(uuid) to service_role;
grant execute on function public.fin_advance_balance(uuid) to service_role;

commit;
