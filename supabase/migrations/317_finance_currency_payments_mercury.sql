-- =====================================================================
-- 317: Finance (new) — step 4: currencies (TTD/USD), student payments,
-- manual payments, Mercury matching, exceptions. Runs after 316.
-- =====================================================================
-- CURRENCIES
--   Every payment line is owed to the tutor in ONE currency (lines.currency).
--   Payout tracking columns are renamed so their names no longer claim TTD:
--     fin_payment_lines.allocated_ttd        -> allocated_amount
--     fin_payment_lines.paid_ttd             -> paid_amount
--     fin_payment_lines.refund_reduction_ttd -> refund_reduction
--     fin_payouts.amount_ttd / lines_total_ttd / advance_applied_ttd /
--       advance_created_ttd                  -> amount / lines_total /
--                                               advance_applied / advance_created
--     fin_payout_batches.total_ttd           -> total
--     fin_payout_allocations.amount_ttd      -> amount
--     fin_tutor_advances.amount_ttd          -> amount
--     fin_refunds.tutor_share_ttd / open_reduction_ttd / advance_ttd /
--       absorbed_ttd                         -> tutor_share / open_reduction /
--                                               advance_amount / absorbed_amount
--   and a currency column is added to payouts, batches, advances, refunds
--   (tutor side) and tutor settings (payout_currency, default TTD).
--   A payout and a batch hold ONE currency. TTD and USD are never summed.
--
--   A line keeps its Stripe facts in TTD (student_paid_ttd, class_price_ttd,
--   commission_ttd, tutor_amount_ttd) and, when Stripe recorded one, in USD
--   (student_paid_usd = the live USD amount Stripe settled the charge at;
--   class_price_usd, commission_usd, tutor_amount_usd follow from it). No
--   fixed or home-made exchange rate is ever used. owed_amount is the
--   tutor_amount in the line's currency; NULL means "amount missing" and the
--   line cannot be paid until a person fixes it.
--
--   The functions from 315/316 are recreated here against the new names.
--
-- STUDENT PAYMENTS
--   fin_invoices          every Stripe subscription invoice (paid, open/failed,
--                         void, uncollectible), mirrored by the sync and the
--                         webhook, for the Payments page.
--   fin_manual_payments   money that arrived by bank transfer or cash; each
--                         one creates a payment line like a Stripe invoice
--                         (due 14 days from the date received).
--
-- MERCURY
--   fin_bank_imports, fin_bank_transactions — rows from an uploaded Mercury
--   CSV export (no API, no credentials). A deposit can be matched to one
--   payment line; the pay-by date then counts from the day it landed.
--
-- Service role only. Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Renames (only when the old name is still there)
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select * from (values
    ('fin_payment_lines',      'allocated_ttd',        'allocated_amount'),
    ('fin_payment_lines',      'paid_ttd',             'paid_amount'),
    ('fin_payment_lines',      'refund_reduction_ttd', 'refund_reduction'),
    ('fin_payouts',            'amount_ttd',           'amount'),
    ('fin_payouts',            'lines_total_ttd',      'lines_total'),
    ('fin_payouts',            'advance_applied_ttd',  'advance_applied'),
    ('fin_payouts',            'advance_created_ttd',  'advance_created'),
    ('fin_payout_batches',     'total_ttd',            'total'),
    ('fin_payout_allocations', 'amount_ttd',           'amount'),
    ('fin_tutor_advances',     'amount_ttd',           'amount'),
    ('fin_refunds',            'tutor_share_ttd',      'tutor_share'),
    ('fin_refunds',            'open_reduction_ttd',   'open_reduction'),
    ('fin_refunds',            'advance_ttd',          'advance_amount'),
    ('fin_refunds',            'absorbed_ttd',         'absorbed_amount')
  ) as t(tbl, old_name, new_name)
  loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = r.tbl and column_name = r.old_name)
       and not exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = r.tbl and column_name = r.new_name) then
      execute format('alter table public.%I rename column %I to %I', r.tbl, r.old_name, r.new_name);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Payment lines: currency, USD facts, source, landing date
-- ---------------------------------------------------------------------
alter table public.fin_payment_lines
  add column if not exists currency          text not null default 'TTD',
  add column if not exists paid_currency     text not null default 'TTD',
  add column if not exists student_paid_usd  numeric(12,2),
  add column if not exists usd_net           numeric(12,2),
  add column if not exists class_price_usd   numeric(12,2),
  add column if not exists commission_usd    numeric(12,2),
  add column if not exists tutor_amount_usd  numeric(12,2),
  add column if not exists usd_source        text,
  add column if not exists source            text not null default 'stripe_invoice',
  add column if not exists landed_on         date,
  add column if not exists bank_txn_id       uuid,
  add column if not exists amount_fixed_by   uuid references public.profiles(id) on delete set null,
  add column if not exists amount_fixed_at   timestamptz;

-- A payment in a currency the tutor is not paid in has no tutor amount in
-- that currency yet: these may now be NULL ("amount missing").
alter table public.fin_payment_lines alter column tutor_amount_ttd drop not null;
alter table public.fin_payment_lines alter column class_price_ttd  drop not null;
alter table public.fin_payment_lines alter column commission_ttd   drop not null;
alter table public.fin_payment_lines alter column student_paid_ttd drop not null;

alter table public.fin_payment_lines drop constraint if exists fin_payment_lines_currency_check;
alter table public.fin_payment_lines add constraint fin_payment_lines_currency_check
  check (currency in ('TTD', 'USD') and paid_currency in ('TTD', 'USD'));
alter table public.fin_payment_lines drop constraint if exists fin_payment_lines_source_check;
alter table public.fin_payment_lines add constraint fin_payment_lines_source_check
  check (source in ('stripe_invoice', 'manual'));

create or replace function public.fin_line_owed(p_currency text, p_ttd numeric, p_usd numeric)
returns numeric
language sql
immutable
as $$
  select case when p_currency = 'USD' then p_usd else p_ttd end
$$;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'fin_payment_lines' and column_name = 'owed_amount') then
    alter table public.fin_payment_lines
      add column owed_amount numeric(12,2)
      generated always as (case when currency = 'USD' then tutor_amount_usd else tutor_amount_ttd end) stored;
  end if;
end $$;

alter table public.fin_payment_lines drop constraint if exists fin_payment_lines_allocation_check;
alter table public.fin_payment_lines add constraint fin_payment_lines_allocation_check check (
  allocated_amount >= 0 and paid_amount >= 0 and paid_amount <= allocated_amount
  and allocated_amount <= coalesce(case when currency = 'USD' then tutor_amount_usd else tutor_amount_ttd end, 0)
);

create index if not exists fin_payment_lines_currency_idx on public.fin_payment_lines (currency, payout_status, due_date);

-- ---------------------------------------------------------------------
-- Payout side: one currency per row
-- ---------------------------------------------------------------------
alter table public.fin_payouts         add column if not exists currency text not null default 'TTD';
alter table public.fin_payout_batches  add column if not exists currency text not null default 'TTD';
alter table public.fin_tutor_advances  add column if not exists currency text not null default 'TTD';
alter table public.fin_refunds         add column if not exists tutor_currency text not null default 'TTD';
alter table public.fin_tutor_settings  add column if not exists payout_currency text not null default 'TTD';

alter table public.fin_payouts drop constraint if exists fin_payouts_currency_check;
alter table public.fin_payouts add constraint fin_payouts_currency_check check (currency in ('TTD', 'USD'));
alter table public.fin_payout_batches drop constraint if exists fin_payout_batches_currency_check;
alter table public.fin_payout_batches add constraint fin_payout_batches_currency_check check (currency in ('TTD', 'USD'));
alter table public.fin_tutor_advances drop constraint if exists fin_tutor_advances_currency_check;
alter table public.fin_tutor_advances add constraint fin_tutor_advances_currency_check check (currency in ('TTD', 'USD'));
alter table public.fin_refunds drop constraint if exists fin_refunds_tutor_currency_check;
alter table public.fin_refunds add constraint fin_refunds_tutor_currency_check check (tutor_currency in ('TTD', 'USD'));
alter table public.fin_tutor_settings drop constraint if exists fin_tutor_settings_currency_check;
alter table public.fin_tutor_settings add constraint fin_tutor_settings_currency_check check (payout_currency in ('TTD', 'USD'));

-- A refund's student money is always the invoice's (TTD); its tutor side is
-- in tutor_currency.
alter table public.fin_refunds alter column stripe_invoice_id set not null;

-- ---------------------------------------------------------------------
-- Stripe invoices (every status) for the Payments page
-- ---------------------------------------------------------------------
create table if not exists public.fin_invoices (
  stripe_invoice_id       text primary key,
  stripe_subscription_id  text,
  stripe_customer_id      text,
  student_id              uuid references public.profiles(id) on delete set null,
  tutor_id                uuid references public.profiles(id) on delete set null,
  class_name              text,
  currency                text not null default 'TTD',
  amount_due              numeric(12,2) not null default 0,
  amount_paid             numeric(12,2) not null default 0,
  discount_total          numeric(12,2) not null default 0,
  credits_total           numeric(12,2) not null default 0,
  -- draft | open | paid | void | uncollectible (Stripe), plus failed when an
  -- open invoice's last payment attempt failed.
  stripe_status           text not null,
  payment_failed          boolean not null default false,
  attempt_count           integer not null default 0,
  hosted_invoice_url      text,
  billing_reason          text,
  created_at_stripe       timestamptz,
  paid_at                 timestamptz,
  is_team_or_test         boolean not null default false,
  livemode                boolean not null default false,
  synced_at               timestamptz not null default now()
);
create index if not exists fin_invoices_created_idx on public.fin_invoices (created_at_stripe desc);
create index if not exists fin_invoices_student_idx on public.fin_invoices (student_id);

-- ---------------------------------------------------------------------
-- Manual student payments (bank transfer, cash)
-- ---------------------------------------------------------------------
create table if not exists public.fin_manual_payments (
  id            uuid primary key,
  student_id    uuid not null references public.profiles(id) on delete restrict,
  tutor_id      uuid not null references public.profiles(id) on delete restrict,
  group_id      uuid,
  class_name    text,
  amount        numeric(12,2) not null check (amount > 0),
  currency      text not null check (currency in ('TTD', 'USD')),
  received_on   date not null,
  method        text not null check (method in ('bank_transfer', 'cash', 'other')),
  note          text,
  line_id       uuid references public.fin_payment_lines(id) on delete set null,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Mercury
-- ---------------------------------------------------------------------
create table if not exists public.fin_bank_imports (
  id           uuid primary key default gen_random_uuid(),
  filename     text,
  row_count    integer not null default 0,
  new_count    integer not null default 0,
  skipped      integer not null default 0,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.fin_bank_transactions (
  id            uuid primary key default gen_random_uuid(),
  import_id     uuid references public.fin_bank_imports(id) on delete set null,
  row_hash      text not null unique,
  posted_date   date not null,
  amount        numeric(12,2) not null,
  currency      text not null default 'USD',
  description   text,
  reference     text,
  status        text,
  raw           jsonb not null default '{}'::jsonb,
  matched_line_id uuid references public.fin_payment_lines(id) on delete set null,
  match_type    text check (match_type is null or match_type in ('auto', 'manual')),
  matched_by    uuid references public.profiles(id) on delete set null,
  matched_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists fin_bank_transactions_posted_idx on public.fin_bank_transactions (posted_date desc);
create unique index if not exists fin_bank_transactions_line_uniq
  on public.fin_bank_transactions (matched_line_id) where matched_line_id is not null;

alter table public.fin_payment_lines drop constraint if exists fin_payment_lines_bank_txn_fk;
alter table public.fin_payment_lines add constraint fin_payment_lines_bank_txn_fk
  foreign key (bank_txn_id) references public.fin_bank_transactions(id) on delete set null;

-- ---------------------------------------------------------------------
-- Exceptions a person has looked at and closed without a money change
-- (e.g. a deposit that is not a student payment, a failed refund that was
-- retried). kind + ref_id identify the row in the Exceptions queue.
-- ---------------------------------------------------------------------
create table if not exists public.fin_exception_dismissals (
  kind          text not null,
  ref_id        text not null,
  note          text,
  dismissed_by  uuid references public.profiles(id) on delete set null,
  dismissed_at  timestamptz not null default now(),
  primary key (kind, ref_id)
);
alter table public.fin_exception_dismissals enable row level security;
revoke all on public.fin_exception_dismissals from anon, authenticated;

alter table public.fin_invoices          enable row level security;
alter table public.fin_manual_payments   enable row level security;
alter table public.fin_bank_imports      enable row level security;
alter table public.fin_bank_transactions enable row level security;
revoke all on public.fin_invoices, public.fin_manual_payments, public.fin_bank_imports,
  public.fin_bank_transactions from anon, authenticated;

-- =====================================================================
-- Functions, recreated against the new names
-- =====================================================================

create or replace function public.fin_line_status(p_owed numeric, p_allocated numeric, p_paid numeric)
returns text
language sql
immutable
as $$
  select case
    when p_owed is not null and p_owed > 0 and p_paid >= p_owed then 'paid'
    when p_owed is not null and p_owed > 0 and p_allocated >= p_owed then 'in_batch'
    else 'scheduled'
  end
$$;

-- Advance still to recover, per currency.
drop function if exists public.fin_advance_balance(uuid);
create or replace function public.fin_advance_balance(p_tutor uuid, p_currency text)
returns numeric
language sql
stable
as $$
  select coalesce((select sum(amount) from public.fin_tutor_advances
                   where tutor_id = p_tutor and currency = p_currency), 0)
       - coalesce((select sum(advance_applied) from public.fin_payouts
                   where tutor_id = p_tutor and currency = p_currency and status in ('prepared', 'sent')), 0)
$$;

create or replace function public.fin_refresh_batch_status(p_batch uuid)
returns void
language plpgsql
as $$
declare
  v_prepared int;
  v_sent int;
  v_status text;
begin
  if p_batch is null then return; end if;
  select count(*) filter (where status = 'prepared'),
         count(*) filter (where status = 'sent')
    into v_prepared, v_sent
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
         total   = coalesce((select sum(amount) from public.fin_payouts
                             where batch_id = p_batch and status <> 'cancelled'), 0)
   where id = p_batch;
end;
$$;

create or replace function public.fin_payment_lines_freeze_paid()
returns trigger
language plpgsql
as $$
declare
  v_in_payout boolean := old.payout_status in ('in_batch', 'paid') or old.allocated_amount > 0 or old.paid_amount > 0;
begin
  -- The currency of a line only changes while none of it is in a payout.
  if new.currency is distinct from old.currency and v_in_payout then
    raise exception 'fin_payment_lines %: currency cannot change once a line is in a payout', old.id;
  end if;

  if current_setting('fin.refund_adjust', true) = 'on' then
    if new.class_price_ttd         is distinct from old.class_price_ttd
    or new.commission_rate_percent is distinct from old.commission_rate_percent
    or new.commission_ttd          is distinct from old.commission_ttd
    or new.student_paid_ttd        is distinct from old.student_paid_ttd
    or new.allocated_amount        is distinct from old.allocated_amount
    or new.paid_amount             is distinct from old.paid_amount
    or new.tutor_id                is distinct from old.tutor_id
    or new.currency                is distinct from old.currency then
      raise exception 'fin_payment_lines %: a refund may only lower the open tutor amount', old.id;
    end if;
    if old.payout_status = 'paid' and (
         new.tutor_amount_ttd is distinct from old.tutor_amount_ttd
      or new.tutor_amount_usd is distinct from old.tutor_amount_usd
      or new.payout_status    is distinct from old.payout_status) then
      raise exception 'fin_payment_lines %: a paid line can never be changed', old.id;
    end if;
    if fin_line_owed(new.currency, new.tutor_amount_ttd, new.tutor_amount_usd)
         > fin_line_owed(old.currency, old.tutor_amount_ttd, old.tutor_amount_usd)
       or fin_line_owed(new.currency, new.tutor_amount_ttd, new.tutor_amount_usd) < old.allocated_amount then
      raise exception 'fin_payment_lines %: a refund cannot touch money already in a payout', old.id;
    end if;
    return new;
  end if;

  -- A paid line never changes again.
  if old.payout_status = 'paid' and (
       new.payout_status    is distinct from old.payout_status
    or new.allocated_amount is distinct from old.allocated_amount
    or new.paid_amount      is distinct from old.paid_amount
    or new.tutor_id         is distinct from old.tutor_id
  ) then
    raise exception 'fin_payment_lines %: a paid line can never be changed', old.id;
  end if;

  -- Amounts are frozen once any part of the line is in a payout.
  if v_in_payout and (
       new.class_price_ttd         is distinct from old.class_price_ttd
    or new.commission_rate_percent is distinct from old.commission_rate_percent
    or new.commission_ttd          is distinct from old.commission_ttd
    or new.tutor_amount_ttd        is distinct from old.tutor_amount_ttd
    or new.student_paid_ttd        is distinct from old.student_paid_ttd
    or new.class_price_usd         is distinct from old.class_price_usd
    or new.commission_usd          is distinct from old.commission_usd
    or new.tutor_amount_usd        is distinct from old.tutor_amount_usd
    or new.student_paid_usd        is distinct from old.student_paid_usd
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
       new.status          is distinct from old.status
    or new.amount          is distinct from old.amount
    or new.currency        is distinct from old.currency
    or new.tutor_id        is distinct from old.tutor_id
    or new.lines_total     is distinct from old.lines_total
    or new.advance_applied is distinct from old.advance_applied
    or new.advance_created is distinct from old.advance_created
  ) then
    raise exception 'fin_payouts %: a % payout can never be changed', old.id, old.status;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- fin_commit_payout_plan — now with batches[] and one currency per payout
--
-- plan = {
--   batches:     [{ id, currency, csv_filename, csv_content, total, payout_count, note }],
--   payouts:     [{ id, batch_id, tutor_id, currency, kind, status, amount, lines_total,
--                   advance_applied, advance_created, line_count, covers, method, paid_on, note }],
--   allocations: [{ payout_id, line_id, amount, expected_remaining }],
--   activity:    [{ action, entity_type, entity_id, before, after, note }]
-- }
-- ---------------------------------------------------------------------
drop function if exists public.fin_commit_payout_plan(jsonb, uuid, text);
create or replace function public.fin_commit_payout_plan(p_plan jsonb, p_actor_id uuid, p_actor_email text)
returns void
language plpgsql
set search_path = public
as $$
declare
  b        jsonb;
  p        jsonb;
  a        jsonb;
  e        jsonb;
  l        public.fin_payment_lines%rowtype;
  v_tutor  uuid;
  v_amt    numeric;
  v_owed   numeric;
  v_status text;
  v_pcur   text;
  v_bcur   text;
  v_applied numeric;
  v_balance numeric;
begin
  for v_tutor in
    select distinct (x->>'tutor_id')::uuid
      from jsonb_array_elements(coalesce(p_plan->'payouts', '[]'::jsonb)) x
     order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || v_tutor::text, 0));
  end loop;

  for b in select * from jsonb_array_elements(coalesce(p_plan->'batches', '[]'::jsonb)) loop
    if b->>'currency' not in ('TTD', 'USD') then
      raise exception 'A batch must be TTD or USD';
    end if;
    insert into fin_payout_batches (id, status, currency, total, payout_count, csv_filename, csv_content, note, created_by)
    values ((b->>'id')::uuid, 'prepared', b->>'currency', coalesce((b->>'total')::numeric, 0),
            coalesce((b->>'payout_count')::int, 0), b->>'csv_filename', b->>'csv_content', b->>'note', p_actor_id);
  end loop;

  for p in select * from jsonb_array_elements(coalesce(p_plan->'payouts', '[]'::jsonb)) loop
    v_pcur := p->>'currency';
    if v_pcur not in ('TTD', 'USD') then
      raise exception 'A payout must be TTD or USD';
    end if;
    if nullif(p->>'batch_id', '') is not null then
      select currency into v_bcur from fin_payout_batches where id = (p->>'batch_id')::uuid;
      if v_bcur is distinct from v_pcur then
        raise exception 'A batch holds one currency only (% payout in a % batch)', v_pcur, v_bcur;
      end if;
    end if;

    v_applied := coalesce((p->>'advance_applied')::numeric, 0);
    if v_applied > 0 then
      v_balance := fin_advance_balance((p->>'tutor_id')::uuid, v_pcur);
      if v_applied > v_balance then
        raise exception 'The % advance to recover for this tutor changed (now %). Reload and try again.', v_pcur, v_balance;
      end if;
    end if;

    insert into fin_payouts (
      id, batch_id, tutor_id, currency, kind, status, amount, lines_total,
      advance_applied, advance_created, line_count, covers, method,
      paid_on, note, created_by, sent_at, sent_by, paid_at
    ) values (
      (p->>'id')::uuid,
      nullif(p->>'batch_id', '')::uuid,
      (p->>'tutor_id')::uuid,
      v_pcur,
      p->>'kind',
      p->>'status',
      (p->>'amount')::numeric,
      coalesce((p->>'lines_total')::numeric, 0),
      v_applied,
      coalesce((p->>'advance_created')::numeric, 0),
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

    if p->>'status' = 'sent' and coalesce((p->>'advance_created')::numeric, 0) > 0 then
      insert into fin_tutor_advances (tutor_id, currency, amount, source, source_id, note, created_by)
      values ((p->>'tutor_id')::uuid, v_pcur, (p->>'advance_created')::numeric, 'payout_overpaid',
              (p->>'id')::uuid, 'Paid more than was owed', p_actor_id);
    end if;
  end loop;

  for a in select * from jsonb_array_elements(coalesce(p_plan->'allocations', '[]'::jsonb)) loop
    select * into l from fin_payment_lines where id = (a->>'line_id')::uuid for update;
    if not found then
      raise exception 'Payment line % no longer exists. Reload and try again.', a->>'line_id';
    end if;
    v_amt  := (a->>'amount')::numeric;
    v_owed := fin_line_owed(l.currency, l.tutor_amount_ttd, l.tutor_amount_usd);
    if v_owed is null then
      raise exception 'A payment line has no % amount. Fix it from Exceptions first.', l.currency;
    end if;
    if l.tutor_id is null
       or l.payout_status <> 'scheduled'
       or (v_owed - l.allocated_amount) <> (a->>'expected_remaining')::numeric
       or v_amt <= 0
       or v_amt > (v_owed - l.allocated_amount)
    then
      raise exception 'A payment line changed since you looked at it (%). Reload and try again.', l.id;
    end if;

    select status, currency into v_status, v_pcur from fin_payouts
     where id = (a->>'payout_id')::uuid and tutor_id = l.tutor_id;
    if not found then
      raise exception 'Payout % is not for the tutor of line %', a->>'payout_id', l.id;
    end if;
    if v_pcur <> l.currency then
      raise exception 'A % line cannot be paid in a % payout', l.currency, v_pcur;
    end if;

    insert into fin_payout_allocations (payout_id, line_id, amount)
    values ((a->>'payout_id')::uuid, l.id, v_amt);

    update fin_payment_lines
       set allocated_amount = allocated_amount + v_amt,
           paid_amount      = paid_amount + case when v_status = 'sent' then v_amt else 0 end,
           payout_status    = fin_line_status(v_owed, allocated_amount + v_amt,
                                paid_amount + case when v_status = 'sent' then v_amt else 0 end),
           paid_out_at      = case
                                when fin_line_status(v_owed, allocated_amount + v_amt,
                                       paid_amount + case when v_status = 'sent' then v_amt else 0 end) = 'paid'
                                then now() else paid_out_at end
     where id = l.id;
  end loop;

  for b in select * from jsonb_array_elements(coalesce(p_plan->'batches', '[]'::jsonb)) loop
    perform fin_refresh_batch_status((b->>'id')::uuid);
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_plan->'activity', '[]'::jsonb)) loop
    insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after, note)
    values (p_actor_id, p_actor_email, e->>'action', e->>'entity_type', e->>'entity_id',
            e->'before', e->'after', e->>'note');
  end loop;
end;
$$;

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
  v_date date := coalesce(p_paid_on, (now() at time zone 'America/Port_of_Spain')::date);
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
       set status = 'sent', sent_at = now(), sent_by = p_actor_id, paid_at = now(), paid_on = v_date
     where id = r.id;

    update fin_payment_lines li
       set paid_amount   = li.paid_amount + al.amount,
           payout_status = fin_line_status(fin_line_owed(li.currency, li.tutor_amount_ttd, li.tutor_amount_usd),
                                           li.allocated_amount, li.paid_amount + al.amount),
           paid_out_at   = case
                             when fin_line_status(fin_line_owed(li.currency, li.tutor_amount_ttd, li.tutor_amount_usd),
                                                  li.allocated_amount, li.paid_amount + al.amount) = 'paid'
                             then now() else li.paid_out_at end
      from fin_payout_allocations al
     where al.payout_id = r.id and al.line_id = li.id;

    if r.advance_created > 0 then
      insert into fin_tutor_advances (tutor_id, currency, amount, source, source_id, note, created_by)
      values (r.tutor_id, r.currency, r.advance_created, 'payout_overpaid', r.id, 'Paid more than was owed', p_actor_id)
      on conflict do nothing;
    end if;

    insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after)
    values (p_actor_id, p_actor_email, 'payout.mark_sent', 'payout', r.id::text,
            jsonb_build_object('status', 'prepared'),
            jsonb_build_object('status', 'sent', 'tutor_id', r.tutor_id, 'currency', r.currency,
                               'amount', r.amount, 'paid_on', v_date, 'batch_id', r.batch_id));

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
     set allocated_amount = li.allocated_amount - al.amount,
         payout_status    = fin_line_status(fin_line_owed(li.currency, li.tutor_amount_ttd, li.tutor_amount_usd),
                                            li.allocated_amount - al.amount, li.paid_amount)
    from fin_payout_allocations al
   where al.payout_id = r.id and al.line_id = li.id;

  update fin_payouts
     set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id, cancel_reason = p_reason
   where id = r.id;

  perform fin_refresh_batch_status(r.batch_id);

  insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after, note)
  values (p_actor_id, p_actor_email, 'payout.cancel', 'payout', r.id::text,
          jsonb_build_object('status', 'prepared', 'currency', r.currency, 'amount', r.amount, 'tutor_id', r.tutor_id),
          jsonb_build_object('status', 'cancelled', 'lines_returned', r.line_count),
          p_reason);
end;
$$;

-- ---------------------------------------------------------------------
-- fin_record_refund — tutor side in the line's currency
--
-- p = {
--   refund: { id, stripe_refund_id, stripe_invoice_id, line_id, payout_id, student_id,
--             tutor_id, class_name, amount_ttd, reason, status, failure_message, source,
--             tutor_effect, rule_applied, tutor_currency, tutor_share, open_reduction,
--             advance_amount, absorbed_amount, note },
--   line:   { id, expected_owed_amount, expected_allocated_amount, expected_paid_amount,
--             new_owed_amount, refunded_class_ttd } | null,
--   activity: [...]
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
  v_owed numeric;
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
    v_owed := fin_line_owed(l.currency, l.tutor_amount_ttd, l.tutor_amount_usd);
    if v_owed is null
       or v_owed <> (ln->>'expected_owed_amount')::numeric
       or l.allocated_amount <> (ln->>'expected_allocated_amount')::numeric
       or l.paid_amount      <> (ln->>'expected_paid_amount')::numeric then
      raise exception 'The tutor''s line changed while refunding. Reload and check it.';
    end if;
    if l.allocated_amount > l.paid_amount then
      raise exception 'This line is in a prepared payout. Cancel that payout first.';
    end if;
    if l.currency <> r->>'tutor_currency' then
      raise exception 'Refund currency does not match the tutor''s line';
    end if;

    v_newt := (ln->>'new_owed_amount')::numeric;
    if v_newt > v_owed or v_newt < l.paid_amount then
      raise exception 'Refund would change money already paid to the tutor';
    end if;
    v_status := case
      when l.payout_status = 'paid' then 'paid'
      when v_newt = 0 and l.paid_amount = 0 then 'cancelled'
      else fin_line_status(v_newt, l.allocated_amount, l.paid_amount)
    end;

    perform set_config('fin.refund_adjust', 'on', true);
    update fin_payment_lines
       set tutor_amount_ttd     = case when l.currency = 'TTD' then v_newt else tutor_amount_ttd end,
           tutor_amount_usd     = case when l.currency = 'USD' then v_newt else tutor_amount_usd end,
           payout_status        = v_status,
           paid_out_at          = case when v_status = 'paid' and l.payout_status <> 'paid' then now() else paid_out_at end,
           refunded_ttd         = refunded_ttd + (r->>'amount_ttd')::numeric,
           refunded_class_ttd   = refunded_class_ttd + coalesce((ln->>'refunded_class_ttd')::numeric, 0),
           refund_reduction     = refund_reduction + (v_owed - v_newt)
     where id = l.id;
    perform set_config('fin.refund_adjust', 'off', true);
  elsif r->>'status' <> 'failed' and nullif(r->>'line_id', '') is not null then
    -- Student money moved but the tutor side is untouched (paid line, or
    -- amount missing): still record the student refund on the line.
    perform set_config('fin.refund_adjust', 'on', true);
    update fin_payment_lines
       set refunded_ttd = refunded_ttd + (r->>'amount_ttd')::numeric
     where id = (r->>'line_id')::uuid;
    perform set_config('fin.refund_adjust', 'off', true);
  end if;

  if r->>'status' <> 'failed' and coalesce((r->>'advance_amount')::numeric, 0) > 0 then
    insert into fin_tutor_advances (tutor_id, currency, amount, source, source_id, note, created_by)
    values ((r->>'tutor_id')::uuid, r->>'tutor_currency', (r->>'advance_amount')::numeric, 'refund_after_payout',
            (r->>'id')::uuid, 'Refund after the tutor was paid', p_actor_id);
  end if;

  insert into fin_refunds (
    id, stripe_refund_id, stripe_invoice_id, line_id, payout_id, student_id, tutor_id,
    class_name, amount_ttd, reason, status, failure_message, source, tutor_effect,
    rule_applied, tutor_currency, tutor_share, open_reduction, advance_amount, absorbed_amount, note,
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
    coalesce(r->>'tutor_currency', 'TTD'),
    coalesce((r->>'tutor_share')::numeric, 0),
    coalesce((r->>'open_reduction')::numeric, 0),
    coalesce((r->>'advance_amount')::numeric, 0),
    coalesce((r->>'absorbed_amount')::numeric, 0),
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

-- ---------------------------------------------------------------------
-- Change a tutor's payout currency. Refused while the tutor has a prepared
-- payout or a part-paid line. Their open lines move to the new currency
-- (each line's amount in that currency comes from what Stripe recorded; a
-- line with no amount in the new currency shows as "amount missing").
-- ---------------------------------------------------------------------
create or replace function public.fin_set_tutor_currency(
  p_tutor uuid, p_currency text, p_actor_id uuid, p_actor_email text
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_old text;
  v_moved integer;
begin
  if p_currency not in ('TTD', 'USD') then
    raise exception 'Choose TTD or USD';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fin_tutor:' || p_tutor::text, 0));

  select payout_currency into v_old from fin_tutor_settings where tutor_id = p_tutor;
  v_old := coalesce(v_old, 'TTD');
  if v_old = p_currency then
    return 0;
  end if;
  if exists (select 1 from fin_payouts where tutor_id = p_tutor and status = 'prepared') then
    raise exception 'This tutor has a prepared payout. Send or cancel it before changing their currency.';
  end if;
  if exists (select 1 from fin_payment_lines
              where tutor_id = p_tutor and payout_status in ('scheduled', 'in_batch') and allocated_amount > 0) then
    raise exception 'This tutor has a part-paid line. Finish paying it before changing their currency.';
  end if;

  insert into fin_tutor_settings (tutor_id, payout_currency, updated_by)
  values (p_tutor, p_currency, p_actor_id)
  on conflict (tutor_id) do update set payout_currency = excluded.payout_currency, updated_by = excluded.updated_by;

  update fin_payment_lines
     set currency = p_currency
   where tutor_id = p_tutor and payout_status = 'scheduled' and allocated_amount = 0 and currency <> p_currency;
  get diagnostics v_moved = row_count;

  insert into fin_activity_log (actor_id, actor_email, action, entity_type, entity_id, before, after)
  values (p_actor_id, p_actor_email, 'wallet.currency', 'tutor', p_tutor::text,
          jsonb_build_object('payout_currency', v_old),
          jsonb_build_object('payout_currency', p_currency, 'open_lines_moved', v_moved));
  return v_moved;
end;
$$;

revoke all on function public.fin_commit_payout_plan(jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_cancel_payout(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_record_refund(jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_set_tutor_currency(uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public.fin_advance_balance(uuid, text) from public, anon, authenticated;
revoke all on function public.fin_refresh_batch_status(uuid) from public, anon, authenticated;
grant execute on function public.fin_commit_payout_plan(jsonb, uuid, text) to service_role;
grant execute on function public.fin_mark_payouts_sent(uuid[], date, uuid, text) to service_role;
grant execute on function public.fin_cancel_payout(uuid, text, uuid, text) to service_role;
grant execute on function public.fin_record_refund(jsonb, uuid, text) to service_role;
grant execute on function public.fin_set_tutor_currency(uuid, text, uuid, text) to service_role;
grant execute on function public.fin_advance_balance(uuid, text) to service_role;
grant execute on function public.fin_refresh_batch_status(uuid) to service_role;

commit;
