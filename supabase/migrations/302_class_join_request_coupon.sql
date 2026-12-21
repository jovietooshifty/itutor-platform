-- =====================================================================
-- MIGRATION 302: a child's join request remembers the coupon link
-- =====================================================================
--
-- A child who opens a coupon link (/student/explore/<id>?coupon=CODE) and
-- presses Join is not allowed to pay: the subscribe route raises a
-- class_join_requests row for their parent instead. The coupon was dropped at
-- that step, so the parent paid the full price. It is now stored on the
-- request and the parent's "Review & pay" carries it to the class page.
--
-- The code is only a hint: checkout re-validates it (class, expiry, uses)
-- exactly as for a link the parent opened themselves.
--
-- Additive and idempotent. No data is changed.
-- =====================================================================

alter table public.class_join_requests add column if not exists coupon_code text;

alter table public.class_join_requests drop constraint if exists class_join_requests_coupon_code_format_check;
alter table public.class_join_requests
  add constraint class_join_requests_coupon_code_format_check
  check (coupon_code is null or coupon_code ~ '^[A-Z0-9-]{4,24}$');

comment on column public.class_join_requests.coupon_code is
  'Coupon code from the link the child joined through. Re-validated at the parent''s checkout.';
