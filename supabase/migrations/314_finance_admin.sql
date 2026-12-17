-- =====================================================================
-- 314: Finance (new) — step 1 of 5
-- =====================================================================
-- New, self-contained finance tables for /admin/finance/*. Nothing here
-- reads from or writes to the old payments / payouts / commission tables,
-- and nothing old is dropped. The old admin finance pages keep working.
--
--   fin_subscriptions       one row per Stripe subscription (mirror)
--   fin_payment_lines       one row per PAID Stripe invoice: what the tutor
--                           is owed for it, due 14 days after the student paid.
--                           stripe_invoice_id is UNIQUE, so the sync and the
--                           webhook can both run any number of times without
--                           creating a duplicate line.
--   fin_payout_batches      a batch of payouts, with the CSV it produced
--   fin_payouts             one payout to one tutor inside a batch
--   fin_commission_rates    commission % with a start date. tutor_id NULL is
--                           the standard rate; a tutor_id row is that tutor's
--                           own rate (rate_percent NULL = "back to standard"
--                           from that date). No row in effect = 0%.
--   fin_tutor_settings      commission exempt, on hold
--   fin_activity_log        every change, who made it, before and after
--
-- A money rule the schema enforces: once a line is in a payout batch or paid
-- (payout_status 'in_batch' or 'paid'), its amounts can no longer change —
-- see fin_payment_lines_freeze_paid below. Commission changes only ever
-- recalculate lines that are still 'scheduled'.
--
-- Service role only: RLS on, no policies. Every read and write goes through
-- /api/admin/finance/*, which checks admin + finance unlock on the server.
-- Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Subscriptions (mirror of Stripe)
-- ---------------------------------------------------------------------
create table if not exists public.fin_subscriptions (
  id                      uuid primary key default gen_random_uuid(),
  stripe_subscription_id  text not null unique,
  stripe_customer_id      text,
  stripe_price_id         text,
  student_id              uuid references public.profiles(id) on delete set null,
  tutor_id                uuid references public.profiles(id) on delete set null,
  group_id                uuid,
  class_name              text,
  -- What the student is charged each period (fee-inclusive, after any
  -- recurring discount), and the class price the tutor's pay is based on.
  student_pays_ttd        numeric(12,2),
  class_price_ttd         numeric(12,2),
  status                  text not null,
  subscribed_at           timestamptz,
  current_period_end      timestamptz,
  last_billed_at          timestamptz,
  cancel_at_period_end    boolean not null default false,
  cancel_at               timestamptz,
  canceled_at             timestamptz,
  ended_at                timestamptz,
  -- Team (staff / admin) or test (is_dev_account) account, for the filter.
  is_team_or_test         boolean not null default false,
  livemode                boolean not null default false,
  metadata                jsonb not null default '{}'::jsonb,
  synced_at               timestamptz not null default now(),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists fin_subscriptions_status_idx  on public.fin_subscriptions (status);
create index if not exists fin_subscriptions_tutor_idx   on public.fin_subscriptions (tutor_id);
create index if not exists fin_subscriptions_student_idx on public.fin_subscriptions (student_id);

-- ---------------------------------------------------------------------
-- Payout batches and payouts (filled in a later step)
-- ---------------------------------------------------------------------
create table if not exists public.fin_payout_batches (
  id            uuid primary key default gen_random_uuid(),
  status        text not null default 'draft'
                check (status in ('draft', 'exported', 'paid', 'cancelled')),
  total_ttd     numeric(12,2) not null default 0,
  payout_count  integer not null default 0,
  csv_filename  text,
  csv_content   text,
  note          text,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  exported_at   timestamptz,
  paid_at       timestamptz,
  updated_at    timestamptz not null default now()
);

create table if not exists public.fin_payouts (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid references public.fin_payout_batches(id) on delete restrict,
  tutor_id      uuid not null references public.profiles(id) on delete restrict,
  amount_ttd    numeric(12,2) not null check (amount_ttd >= 0),
  line_count    integer not null default 0,
  status        text not null default 'pending'
                check (status in ('pending', 'paid', 'failed', 'cancelled')),
  reference     text,
  paid_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists fin_payouts_batch_idx on public.fin_payouts (batch_id);
create index if not exists fin_payouts_tutor_idx on public.fin_payouts (tutor_id);

-- ---------------------------------------------------------------------
-- Payment lines owed to tutors
-- ---------------------------------------------------------------------
create table if not exists public.fin_payment_lines (
  id                       uuid primary key default gen_random_uuid(),
  stripe_invoice_id        text not null unique,
  stripe_subscription_id   text,
  student_id               uuid references public.profiles(id) on delete set null,
  tutor_id                 uuid references public.profiles(id) on delete set null,
  group_id                 uuid,
  class_name               text,
  paid_at                  timestamptz not null,
  -- What the student actually paid on this invoice.
  student_paid_ttd         numeric(12,2) not null default 0,
  -- The full class price (Stripe price metadata base_amount_ttd).
  class_price_ttd          numeric(12,2) not null default 0,
  -- Where class_price_ttd came from: price_metadata | subscription_metadata
  -- | amount_paid (last resort, flagged for review).
  class_price_source       text not null default 'price_metadata',
  commission_rate_percent  numeric(5,2) not null default 0,
  commission_ttd           numeric(12,2) not null default 0,
  tutor_amount_ttd         numeric(12,2) not null default 0,
  due_date                 date not null,
  payout_status            text not null default 'scheduled'
                           check (payout_status in ('scheduled', 'in_batch', 'paid', 'cancelled')),
  payout_id                uuid references public.fin_payouts(id) on delete set null,
  paid_out_at              timestamptz,
  livemode                 boolean not null default false,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists fin_payment_lines_sub_idx    on public.fin_payment_lines (stripe_subscription_id);
create index if not exists fin_payment_lines_tutor_idx  on public.fin_payment_lines (tutor_id);
create index if not exists fin_payment_lines_status_idx on public.fin_payment_lines (payout_status, due_date);
create index if not exists fin_payment_lines_paid_idx   on public.fin_payment_lines (paid_at);

-- Money already in a batch or paid out never changes.
create or replace function public.fin_payment_lines_freeze_paid()
returns trigger
language plpgsql
as $$
begin
  if old.payout_status in ('in_batch', 'paid') and (
       new.class_price_ttd         is distinct from old.class_price_ttd
    or new.commission_rate_percent is distinct from old.commission_rate_percent
    or new.commission_ttd          is distinct from old.commission_ttd
    or new.tutor_amount_ttd        is distinct from old.tutor_amount_ttd
    or new.student_paid_ttd        is distinct from old.student_paid_ttd
  ) then
    raise exception 'fin_payment_lines %: amounts are frozen once a line is in a batch or paid', old.id;
  end if;
  return new;
end;
$$;

drop trigger if exists fin_payment_lines_freeze_paid on public.fin_payment_lines;
create trigger fin_payment_lines_freeze_paid
  before update on public.fin_payment_lines
  for each row execute function public.fin_payment_lines_freeze_paid();

-- ---------------------------------------------------------------------
-- Commission rates with a start date
-- ---------------------------------------------------------------------
create table if not exists public.fin_commission_rates (
  id                      uuid primary key default gen_random_uuid(),
  -- NULL = the standard rate for everyone.
  tutor_id                uuid references public.profiles(id) on delete cascade,
  -- NULL only on a tutor row: "use the standard rate again from this date".
  rate_percent            numeric(5,2) check (rate_percent is null or (rate_percent >= 0 and rate_percent <= 100)),
  effective_from          date not null,
  -- The rate that was in effect for the same scope on effective_from before
  -- this row was added. For the history table.
  previous_rate_percent   numeric(5,2),
  created_by              uuid references public.profiles(id) on delete set null,
  created_at              timestamptz not null default now(),
  constraint fin_commission_rates_standard_has_rate
    check (tutor_id is not null or rate_percent is not null)
);

create index if not exists fin_commission_rates_lookup_idx
  on public.fin_commission_rates (tutor_id, effective_from desc, created_at desc);

-- ---------------------------------------------------------------------
-- Per-tutor finance settings
-- ---------------------------------------------------------------------
create table if not exists public.fin_tutor_settings (
  tutor_id           uuid primary key references public.profiles(id) on delete cascade,
  commission_exempt  boolean not null default false,
  on_hold            boolean not null default false,
  on_hold_reason     text,
  updated_by         uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------
create table if not exists public.fin_activity_log (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid references public.profiles(id) on delete set null,
  -- Kept as text so the log still says who did it if the profile goes.
  actor_email   text,
  -- e.g. finance.unlock, finance.unlock_failed, finance.lock, stripe.sync,
  -- subscription.cancel, commission.standard_set, commission.tutor_rate_set,
  -- commission.tutor_rate_cleared, commission.exempt_on, commission.exempt_off
  action        text not null,
  entity_type   text,
  entity_id     text,
  before        jsonb,
  after         jsonb,
  note          text,
  created_at    timestamptz not null default now()
);

create index if not exists fin_activity_log_created_idx on public.fin_activity_log (created_at desc);
create index if not exists fin_activity_log_entity_idx  on public.fin_activity_log (entity_type, entity_id);
create index if not exists fin_activity_log_action_idx  on public.fin_activity_log (action, actor_id, created_at desc);

-- ---------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------
create or replace function public.fin_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'fin_subscriptions', 'fin_payment_lines', 'fin_payout_batches',
    'fin_payouts', 'fin_tutor_settings'
  ] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format(
      'create trigger %I_touch before update on public.%I for each row execute function public.fin_touch_updated_at()',
      t, t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Service role only
-- ---------------------------------------------------------------------
alter table public.fin_subscriptions    enable row level security;
alter table public.fin_payment_lines    enable row level security;
alter table public.fin_payout_batches   enable row level security;
alter table public.fin_payouts          enable row level security;
alter table public.fin_commission_rates enable row level security;
alter table public.fin_tutor_settings   enable row level security;
alter table public.fin_activity_log     enable row level security;

revoke all on public.fin_subscriptions, public.fin_payment_lines,
  public.fin_payout_batches, public.fin_payouts, public.fin_commission_rates,
  public.fin_tutor_settings, public.fin_activity_log
  from anon, authenticated;

commit;
