-- =====================================================================
-- 308: class and tutor activity for the marketing admin
-- =====================================================================
-- Read models behind /admin/marketing/activity (Marketing Admin Account Spec,
-- "Class and tutor activity"). Computed in the database so the view covers
-- every class and tutor — the admin class list stops at 500 rows — and so a
-- tutor's status follows archive/restore with no extra bookkeeping.
--
-- Rules (spec, as decided 5 Dec 2026):
--   Active class   = status PUBLISHED and not archived
--   Inactive class = archived (archived_at set). The reason is shown:
--                      auto     — archived_reason = 'auto_inactive' (the 90-day cron)
--                      admin    — an admin_audit_log 'class.archive' row, with its note
--                      tutor    — anything else
--   Draft class    = neither; never makes a tutor active
--   Active tutor   = at least one active class
--   Inactive tutor = none; never_published marks tutors with no class beyond drafts
--
-- Classes "on a break" (shown as Paused) wait for the break feature, which is
-- not on staging yet.
--
-- Service role only: the marketing role reads these through
-- /api/admin/marketing/activity, which checks requireAdmin('marketing').
-- Idempotent.

create or replace function public.marketing_class_activity()
returns table (
  group_id          uuid,
  name              text,
  subject           text,
  tutor_id          uuid,
  tutor_name        text,
  activity_status   text,      -- 'active' | 'inactive' | 'draft'
  archive_reason    text,      -- 'auto' | 'admin' | 'tutor' | null
  archive_note      text,
  archived_at       timestamptz,
  created_at        timestamptz,
  paid_students     integer,
  last_session_at   timestamptz,
  next_session_at   timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with occ as (
    select gs.group_id,
           max(o.scheduled_start_at) filter (where o.scheduled_start_at <= now()) as last_at,
           min(o.scheduled_start_at) filter (where o.scheduled_start_at >  now()) as next_at
    from public.group_sessions gs
    join public.group_session_occurrences o on o.group_session_id = gs.id
    where coalesce(o.status, '') <> 'cancelled'
      and o.cancelled_at is null
    group by gs.group_id
  ),
  paid as (
    select e.group_id, count(distinct e.student_id)::int as n
    from public.group_enrollments e
    where e.status in ('ACTIVE', 'GRACE', 'SECURED')
      and e.payment_status in ('PAID', 'PARTIALLY_REFUNDED')
    group by e.group_id
  ),
  admin_archive as (
    select distinct on (a.target_id)
           a.target_id as group_id,
           coalesce(a.reason, a.details->>'reason') as note,
           a.created_at
    from public.admin_audit_log a
    where a.action = 'class.archive'
    order by a.target_id, a.created_at desc
  )
  select
    g.id,
    g.name,
    g.subject,
    g.tutor_id,
    coalesce(nullif(p.display_name, ''), p.full_name),
    case
      when g.archived_at is not null then 'inactive'
      when g.status = 'PUBLISHED'    then 'active'
      else 'draft'
    end,
    case
      when g.archived_at is null                 then null
      when g.archived_reason = 'auto_inactive'   then 'auto'
      when aa.group_id is not null
       and aa.created_at >= g.archived_at - interval '5 minutes' then 'admin'
      else 'tutor'
    end,
    case
      when g.archived_at is not null
       and g.archived_reason is distinct from 'auto_inactive'
       and aa.created_at >= g.archived_at - interval '5 minutes' then aa.note
    end,
    g.archived_at,
    g.created_at,
    coalesce(paid.n, 0),
    occ.last_at,
    occ.next_at
  from public.groups g
  left join public.profiles p   on p.id = g.tutor_id
  left join occ                 on occ.group_id = g.id
  left join paid                on paid.group_id = g.id
  left join admin_archive aa    on aa.group_id = g.id;
$$;

create or replace function public.marketing_tutor_activity()
returns table (
  tutor_id          uuid,
  name              text,
  email             text,
  activity_status   text,      -- 'active' | 'inactive'
  never_published   boolean,
  active_classes    integer,
  inactive_classes  integer,
  draft_classes     integer,
  last_session_at   timestamptz,
  joined_at         timestamptz,
  is_dev_account    boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with c as (
    select * from public.marketing_class_activity()
  ),
  per_tutor as (
    select c.tutor_id,
           count(*) filter (where c.activity_status = 'active')::int   as active_n,
           count(*) filter (where c.activity_status = 'inactive')::int as inactive_n,
           count(*) filter (where c.activity_status = 'draft')::int    as draft_n,
           max(c.last_session_at) as last_at
    from c
    group by c.tutor_id
  )
  select
    p.id,
    coalesce(nullif(p.display_name, ''), p.full_name),
    p.email,
    case when coalesce(t.active_n, 0) > 0 then 'active' else 'inactive' end,
    coalesce(t.active_n, 0) + coalesce(t.inactive_n, 0) = 0,
    coalesce(t.active_n, 0),
    coalesce(t.inactive_n, 0),
    coalesce(t.draft_n, 0),
    t.last_at,
    p.created_at,
    coalesce(p.is_dev_account, false)
  from public.profiles p
  left join per_tutor t on t.tutor_id = p.id
  where p.role = 'tutor';
$$;

revoke all on function public.marketing_class_activity() from public, anon, authenticated;
revoke all on function public.marketing_tutor_activity() from public, anon, authenticated;
grant execute on function public.marketing_class_activity() to service_role;
grant execute on function public.marketing_tutor_activity() to service_role;
