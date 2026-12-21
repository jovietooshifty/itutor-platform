-- 342_welcome_back_version.sql
--
-- The Welcome back flow for existing users (spec: "Welcome back flow: spec for
-- existing users"). One column says which version of the flow a profile has
-- finished:
--
--   profiles.welcome_back_version  smallint, NOT NULL. A user is done when it is
--                                  at least the current version (lib/welcome/version.ts).
--
-- ── EXISTING ROWS READ 0, NEW ROWS START AT 1 ──────────────────────────────
-- ADD COLUMN ... DEFAULT 0 stores 0 as the column's "missing value": no row is
-- rewritten, and profiles.updated_at (which feeds the Customer.io watermark) is
-- not bumped for every account. Every account that exists today therefore reads
-- 0 and is behind the current version.
--
-- SET DEFAULT 1 then changes the default for rows inserted from now on. It does
-- NOT touch the stored missing value, so existing rows still read 0. Without it,
-- every account created after launch would read 0 and be sent through a flow
-- written for people who were already here.
--
-- Additive only. Until this is applied the route and the gate fail open: the
-- column is absent from the profile, so nobody is sent to the flow.
--
-- Apply to staging with a script, never `supabase db push` (staging is a branch
-- of production and db push would replay earlier migrations).

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS welcome_back_version smallint NOT NULL DEFAULT 0;

ALTER TABLE public.profiles
  ALTER COLUMN welcome_back_version SET DEFAULT 1;

COMMENT ON COLUMN public.profiles.welcome_back_version IS
  'Welcome back flow version this profile has finished. Existing rows read 0; rows created after migration 342 start at 1.';
