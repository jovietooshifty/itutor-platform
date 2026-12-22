-- =====================================================================
-- 318: Finance (new) — refunds made directly in Stripe. Runs after 317.
-- =====================================================================
-- Refunds made in the Stripe dashboard (not from Finance (new)) are now
-- mirrored into fin_refunds by the webhook and by "Sync with Stripe":
--   source = 'stripe'          made in Stripe, not here
--   tutor_effect = 'needs_review'  the tutor's money is NOT changed
--                              automatically; it shows in Exceptions.
-- Each one also gets an activity log entry (action 'refund.stripe_dashboard',
-- actor "Stripe"), which the Refunds & holds page uses to highlight it.
-- Idempotent.

begin;

alter table public.fin_refunds drop constraint if exists fin_refunds_source_check;
alter table public.fin_refunds
  add constraint fin_refunds_source_check
  check (source in ('invoice', 'payout_cancel', 'stripe'));

create index if not exists fin_activity_log_entity_id_idx on public.fin_activity_log (entity_id);

commit;
