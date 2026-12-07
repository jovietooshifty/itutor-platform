-- =====================================================================
-- 312: growth dashboard settings and summary
-- =====================================================================
-- Marketing Admin Account Spec, "Growth dashboard".
--
--   marketing_settings — one row: the app launch date (day one of the 90),
--     the paid-join target (5,000) and its window (90 days). The launch date
--     is not decided yet (spec Q3), so it starts empty and a full admin sets
--     it on the dashboard. Until then the dashboard shows totals but no pace.
--
--   marketing_growth_summary(p_since, p_until) — every number on the
--     dashboard in one call, so the page and a hand-written check of it read
--     the same rules:
--       range       paid joins by status (by paid_at) and signups by role
--                   (by created_at), in [since, until)
--       cumulative  the same since the launch date (all time when unset)
--       target      confirmed joins since launch, days elapsed, days left
--       active_paid_enrollments  distinct student-class pairs whose
--                   enrollment is ACTIVE, GRACE or SECURED and paid — kept
--                   apart from cumulative joins: a cancellation lowers it,
--                   never the joins.
--     Dev/test accounts (is_dev_account) are excluded throughout. Counts
--     only: no payout amounts (spec Q5).
--
-- Service role only. Idempotent.

begin;

create table if not exists public.marketing_settings (
  id               boolean primary key default true check (id),
  app_launch_date  date,
  join_target      integer not null default 5000 check (join_target > 0),
  target_days      integer not null default 90   check (target_days > 0),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references public.profiles(id) on delete set null
);

insert into public.marketing_settings (id) values (true) on conflict (id) do nothing;

alter table public.marketing_settings enable row level security;
revoke all on public.marketing_settings from anon, authenticated;

create or replace function public.marketing_growth_summary(
  p_since timestamptz default null,
  p_until timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s          marketing_settings;
  v_launch   timestamptz;
  v_result   jsonb;
begin
  select * into s from marketing_settings where id;
  -- Day one starts at midnight Trinidad time (UTC-4).
  v_launch := case when s.app_launch_date is null then null
                   else (s.app_launch_date::timestamp at time zone 'America/Port_of_Spain') end;

  with joins as (
    select pj.status, pj.paid_at
      from paid_joins pj
      join profiles p on p.id = pj.student_id
     where not coalesce(p.is_dev_account, false)
  ),
  signups as (
    select p.role, p.created_at
      from profiles p
     where not coalesce(p.is_dev_account, false)
       and p.role in ('student', 'parent', 'tutor')
  ),
  enrol as (
    select count(distinct (e.student_id, e.group_id)) as n
      from group_enrollments e
      join profiles p on p.id = e.student_id
     where e.status in ('ACTIVE', 'GRACE', 'SECURED')
       and e.payment_status in ('PAID', 'PARTIALLY_REFUNDED')
       and not coalesce(p.is_dev_account, false)
  )
  select jsonb_build_object(
    'settings', jsonb_build_object(
      'app_launch_date', s.app_launch_date,
      'join_target', coalesce(s.join_target, 5000),
      'target_days', coalesce(s.target_days, 90)
    ),
    'range', jsonb_build_object(
      'since', p_since,
      'until', p_until,
      'joins_pending',   (select count(*) from joins where status = 'pending'   and (p_since is null or paid_at >= p_since) and (p_until is null or paid_at < p_until)),
      'joins_confirmed', (select count(*) from joins where status = 'confirmed' and (p_since is null or paid_at >= p_since) and (p_until is null or paid_at < p_until)),
      'joins_refunded',  (select count(*) from joins where status = 'refunded'  and (p_since is null or paid_at >= p_since) and (p_until is null or paid_at < p_until)),
      'signups_student', (select count(*) from signups where role = 'student' and (p_since is null or created_at >= p_since) and (p_until is null or created_at < p_until)),
      'signups_parent',  (select count(*) from signups where role = 'parent'  and (p_since is null or created_at >= p_since) and (p_until is null or created_at < p_until)),
      'signups_tutor',   (select count(*) from signups where role = 'tutor'   and (p_since is null or created_at >= p_since) and (p_until is null or created_at < p_until))
    ),
    'cumulative', jsonb_build_object(
      'since', v_launch,
      'joins_pending',   (select count(*) from joins where status = 'pending'   and (v_launch is null or paid_at >= v_launch)),
      'joins_confirmed', (select count(*) from joins where status = 'confirmed' and (v_launch is null or paid_at >= v_launch)),
      'joins_refunded',  (select count(*) from joins where status = 'refunded'  and (v_launch is null or paid_at >= v_launch)),
      'signups_student', (select count(*) from signups where role = 'student' and (v_launch is null or created_at >= v_launch)),
      'signups_parent',  (select count(*) from signups where role = 'parent'  and (v_launch is null or created_at >= v_launch)),
      'signups_tutor',   (select count(*) from signups where role = 'tutor'   and (v_launch is null or created_at >= v_launch))
    ),
    'target', case when v_launch is null then null else jsonb_build_object(
      'launch_at', v_launch,
      'confirmed', (select count(*) from joins
                     where status = 'confirmed'
                       and paid_at >= v_launch
                       and paid_at <  v_launch + make_interval(days => coalesce(s.target_days, 90))),
      'days_elapsed', greatest(0, least(coalesce(s.target_days, 90),
                        floor(extract(epoch from (now() - v_launch)) / 86400)::int)),
      'days_left', greatest(0, coalesce(s.target_days, 90)
                        - greatest(0, floor(extract(epoch from (now() - v_launch)) / 86400)::int))
    ) end,
    'active_paid_enrollments', (select n from enrol),
    'generated_at', now()
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.marketing_growth_summary(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.marketing_growth_summary(timestamptz, timestamptz) to service_role;

commit;
