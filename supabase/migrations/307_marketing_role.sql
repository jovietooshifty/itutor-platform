-- =====================================================================
-- 307: the 'marketing' role
-- =====================================================================
-- A limited admin account for growth work (Marketing Admin Account Spec,
-- Dec 2026). It reaches only the marketing areas of /admin: the growth
-- dashboard, attribution links, campaign credit codes, class and tutor
-- activity, unmet demand and Email Management.
--
-- Why a new role value and not role = 'admin' plus a scope column: every RLS
-- policy keyed on is_admin() / role = 'admin' (47 of them) and every
-- requireAdmin('full') route would admit an admin with a scope column. With a
-- separate role they refuse it by default, and the marketing surfaces opt in
-- server-side with requireAdmin('marketing'), reading through the service role.
--
-- Assigning the role: profiles_guard_privileged_columns (mig 217) already
-- refuses any role change made by a user request other than to student/parent,
-- so 'marketing' can only be set by the service role or SQL:
--
--   update public.profiles set role = 'marketing' where email = '<address>';
--
-- Idempotent.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('student', 'parent', 'tutor', 'admin', 'marketing'));
