-- 303: when a student first shared their invite link (owner, 1 Dec 2026).
--
-- The "Invite a friend" quest on the new Student Home ticks when the student
-- taps any share button on Rewards (copy, WhatsApp, Instagram, More, a friend
-- tile), not only once a friend signs up. Nothing recorded a share before.
--
-- Additive: one nullable column, no backfill, no policy change. It is written
-- only by POST /api/student/invite-shared with the service role, and read by
-- GET /api/student/home with the service role. Until this is applied both
-- routes carry on without it (the quest falls back to the referrals count).

alter table public.profiles
  add column if not exists invite_shared_at timestamptz;

comment on column public.profiles.invite_shared_at is
  'First time the user tapped a share button for their invite link (Rewards). Set once, never cleared.';
