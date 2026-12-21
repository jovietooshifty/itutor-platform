-- =====================================================================
-- MIGRATION 300: coupons, scholarships and fixed-price promotions
-- =====================================================================
--
-- The founder's "Coupons & promotions" section (product sprint, Part 4).
-- Everything lives in group_promotions, the discount table checkout already
-- reads and attributes (group_enrollments.promotion_id,
-- subscription_payments.promotion_id). There is no second discount system.
--
--   coupon        a shareable code for one class, group-wide (user_id NULL).
--                 Applies ONLY when the code is supplied at checkout.
--   scholarship   one student's own price for one class (user_id set).
--   time-limited  the whole-class promotion; an explicit end date now lives
--                 in expires_at ("20% off until 15 January").
--
-- NEW COLUMNS
--   code           the coupon's code, uppercase, unique. Only on 'coupon'.
--   new_price_ttd  the price the teacher typed. When set it IS the price;
--                  `discount` is then only the rounded percentage for display.
--                  A whole-number percentage cannot say TT$200 -> TT$175.
--   max_uses       NULL = unlimited. Counted on PAID checkouts (use_count).
--   use_count      paid checkouts that used the coupon.
--
-- price_duration_months NOW MEANS (it was stored but never enforced):
--   NULL  every payment (Stripe duration 'forever' — what every existing
--         group-wide row already got)
--   1     the first payment only (Stripe 'once')
--   N     the first N monthly payments (Stripe 'repeating', N months)
--
-- REDEMPTIONS
-- group_promotion_redemptions is a ledger of who used a code coupon. A row is
-- RESERVED when a checkout starts (for as long as the seat is held) and becomes
-- REDEEMED when the payment succeeds. Reservations count against max_uses, so
-- two families checking out at the same moment cannot both take the last use;
-- an abandoned checkout's reservation simply lapses. reserve_ and
-- redeem_group_promotion lock the promotion row (the 269 credit-code model).
--
-- RLS: the old read policy exposed every active group-wide row to any client,
-- which would now include coupon codes — anyone could list them. Coupons are
-- removed from that policy; checkout and the quote route use the service
-- client. Tutors still read their own rows through "Tutors manage own
-- promotions".
--
-- Additive and idempotent. No data is changed.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------

alter table public.group_promotions add column if not exists code text;
alter table public.group_promotions add column if not exists new_price_ttd numeric(10,2);
alter table public.group_promotions add column if not exists max_uses integer;
alter table public.group_promotions add column if not exists use_count integer not null default 0;

comment on column public.group_promotions.code is
  'Coupon code (kind = coupon only). Uppercase; matched case-insensitively. Never readable by non-owners (RLS).';
comment on column public.group_promotions.new_price_ttd is
  'The price the teacher set. When present checkout charges exactly this; discount is then a rounded display percentage.';
comment on column public.group_promotions.max_uses is
  'Coupon only. NULL = unlimited. Reserved + redeemed uses count against it.';
comment on column public.group_promotions.use_count is
  'Paid checkouts that used this coupon (incremented by redeem_group_promotion).';
comment on column public.group_promotions.price_duration_months is
  'How many monthly payments the discount covers: NULL = every payment, 1 = first payment only, N = first N payments.';

-- ---------------------------------------------------------------------
-- Constraints (names verified on staging 2026-11-28)
-- ---------------------------------------------------------------------

alter table public.group_promotions drop constraint if exists group_promotions_kind_check;
alter table public.group_promotions
  add constraint group_promotions_kind_check
  check (kind in ('early-bird', 'time-limited', 'open-ended', 'personal-coupon', 'coupon', 'scholarship'));

-- An owned row is a personal discount and a personal discount has an owner.
alter table public.group_promotions drop constraint if exists group_promotions_personal_owner_check;
alter table public.group_promotions
  add constraint group_promotions_personal_owner_check
  check ((kind in ('personal-coupon', 'scholarship')) = (user_id is not null));

-- A coupon has a code and only a coupon has one.
alter table public.group_promotions drop constraint if exists group_promotions_coupon_code_check;
alter table public.group_promotions
  add constraint group_promotions_coupon_code_check
  check ((kind = 'coupon') = (code is not null));

alter table public.group_promotions drop constraint if exists group_promotions_code_format_check;
alter table public.group_promotions
  add constraint group_promotions_code_format_check
  check (code is null or code ~ '^[A-Z0-9-]{4,24}$');

-- 0 is now allowed: a fixed price a hair under the class price rounds to 0%,
-- and a free scholarship is 100%.
alter table public.group_promotions drop constraint if exists group_promotions_discount_check;
alter table public.group_promotions
  add constraint group_promotions_discount_check
  check (discount >= 0 and discount <= 100);

alter table public.group_promotions drop constraint if exists group_promotions_new_price_check;
alter table public.group_promotions
  add constraint group_promotions_new_price_check
  check (new_price_ttd is null or new_price_ttd >= 0);

alter table public.group_promotions drop constraint if exists group_promotions_max_uses_check;
alter table public.group_promotions
  add constraint group_promotions_max_uses_check
  check (max_uses is null or max_uses >= 1);

alter table public.group_promotions drop constraint if exists group_promotions_duration_months_check;
alter table public.group_promotions
  add constraint group_promotions_duration_months_check
  check (price_duration_months is null or price_duration_months >= 1) not valid;

create unique index if not exists group_promotions_code_key
  on public.group_promotions (code) where code is not null;

-- ---------------------------------------------------------------------
-- RLS: coupon rows are not readable by anyone but their tutor
-- ---------------------------------------------------------------------

drop policy if exists "Read active promotions" on public.group_promotions;
create policy "Read active promotions"
  on public.group_promotions
  for select
  using (
    active = true
    and kind <> 'coupon'
    and (user_id is null or user_id = auth.uid())
  );

-- ---------------------------------------------------------------------
-- Redemption ledger (service role only)
-- ---------------------------------------------------------------------

create table if not exists public.group_promotion_redemptions (
  id                       uuid primary key default gen_random_uuid(),
  promotion_id             uuid not null references public.group_promotions(id) on delete cascade,
  student_id               uuid not null references public.profiles(id) on delete cascade,
  status                   text not null default 'reserved' check (status in ('reserved', 'redeemed')),
  reserved_until           timestamptz,
  redeemed_at              timestamptz,
  subscription_payment_id  uuid,
  created_at               timestamptz not null default now(),
  constraint group_promotion_redemptions_once unique (promotion_id, student_id)
);

create index if not exists idx_group_promotion_redemptions_live
  on public.group_promotion_redemptions (promotion_id, status, reserved_until);

revoke all on public.group_promotion_redemptions from anon, authenticated;
alter table public.group_promotion_redemptions enable row level security;

-- ---------------------------------------------------------------------
-- reserve_group_promotion: hold one use of a code coupon for a checkout
-- ---------------------------------------------------------------------
-- {ok:true} or {ok:false, reason}: not_found, inactive, expired,
-- already_used, max_reached. Re-reserving for the same student extends the
-- hold and never counts twice.

create or replace function public.reserve_group_promotion(
  p_promotion_id uuid,
  p_student_id uuid,
  p_until timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_promo public.group_promotions;
  v_existing public.group_promotion_redemptions;
  v_live int;
begin
  select * into v_promo from public.group_promotions where id = p_promotion_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if not v_promo.active then return jsonb_build_object('ok', false, 'reason', 'inactive'); end if;
  if v_promo.expires_at is not null and v_promo.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  select * into v_existing from public.group_promotion_redemptions
   where promotion_id = p_promotion_id and student_id = p_student_id;
  if found then
    if v_existing.status = 'redeemed' then
      return jsonb_build_object('ok', false, 'reason', 'already_used');
    end if;
    update public.group_promotion_redemptions
       set reserved_until = greatest(coalesce(reserved_until, p_until), p_until)
     where id = v_existing.id;
    return jsonb_build_object('ok', true, 'reservation_id', v_existing.id);
  end if;

  if v_promo.max_uses is not null then
    select count(*) into v_live from public.group_promotion_redemptions
     where promotion_id = p_promotion_id
       and status = 'reserved'
       and reserved_until > now();
    if coalesce(v_promo.use_count, 0) + v_live >= v_promo.max_uses then
      return jsonb_build_object('ok', false, 'reason', 'max_reached');
    end if;
  end if;

  insert into public.group_promotion_redemptions (promotion_id, student_id, status, reserved_until)
  values (p_promotion_id, p_student_id, 'reserved', p_until)
  returning id into v_existing.id;

  return jsonb_build_object('ok', true, 'reservation_id', v_existing.id);
end;
$$;

-- ---------------------------------------------------------------------
-- redeem_group_promotion: a payment that used this promotion succeeded
-- ---------------------------------------------------------------------
-- Idempotent (webhook redeliveries). Never refuses: the money has moved, so
-- a payment that landed after its reservation lapsed still counts, even if
-- that takes a coupon one past max_uses.
--   coupon                     ledger row -> redeemed, use_count + 1 (once)
--   scholarship/personal-coupon redeemed_at stamped (so it is not reusable)
--   other kinds                nothing (early-bird counts enrolments)

create or replace function public.redeem_group_promotion(
  p_promotion_id uuid,
  p_student_id uuid,
  p_subscription_payment_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_promo public.group_promotions;
  v_row public.group_promotion_redemptions;
begin
  select * into v_promo from public.group_promotions where id = p_promotion_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  if v_promo.kind in ('scholarship', 'personal-coupon') then
    update public.group_promotions set redeemed_at = coalesce(redeemed_at, now()) where id = p_promotion_id;
    return jsonb_build_object('ok', true, 'kind', v_promo.kind);
  end if;

  if v_promo.kind <> 'coupon' then
    return jsonb_build_object('ok', true, 'kind', v_promo.kind, 'counted', false);
  end if;

  select * into v_row from public.group_promotion_redemptions
   where promotion_id = p_promotion_id and student_id = p_student_id
   for update;

  if found and v_row.status = 'redeemed' then
    return jsonb_build_object('ok', true, 'kind', 'coupon', 'idempotent', true);
  end if;

  if found then
    update public.group_promotion_redemptions
       set status = 'redeemed', redeemed_at = now(), reserved_until = null,
           subscription_payment_id = coalesce(p_subscription_payment_id, subscription_payment_id)
     where id = v_row.id;
  else
    insert into public.group_promotion_redemptions (promotion_id, student_id, status, redeemed_at, subscription_payment_id)
    values (p_promotion_id, p_student_id, 'redeemed', now(), p_subscription_payment_id);
  end if;

  update public.group_promotions set use_count = coalesce(use_count, 0) + 1 where id = p_promotion_id;
  return jsonb_build_object('ok', true, 'kind', 'coupon', 'counted', true);
end;
$$;

revoke all on function public.reserve_group_promotion(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.redeem_group_promotion(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_group_promotion(uuid, uuid, timestamptz) to service_role;
grant execute on function public.redeem_group_promotion(uuid, uuid, uuid) to service_role;

commit;
