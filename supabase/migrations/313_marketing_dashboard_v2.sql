-- =====================================================================
-- 313: marketing dashboard v2 (Dec 7 2026 review with Liam)
-- =====================================================================
--   marketing_growth_events()   the raw timeline behind the range charts on
--     /admin/marketing: one entry per signup and per paid join, with the
--     instant a paid join stopped counting as active. The API buckets them
--     (24h .. Max) so every range reads the same rules.
--       A paid join is ACTIVE while it is not refunded and the student still
--       has a paid ACTIVE / GRACE / SECURED enrollment in that class: paid
--       joins behave like subscriptions and drop when someone stops paying.
--       ended_at for an inactive join = refunded_at, else the enrollment's
--       cancelled_at, current_period_end or updated_at (best evidence of
--       when the paying stopped).
--       first_period_end = period_end of the joining payment, so retention
--       ("still paying after the first period") can be computed.
--
--   campaign_link_join_stats(since, until)  per link: paid joins (not
--     refunded), confirmed, pending, still active, and FREE class joins —
--     approved class memberships with no paid join behind them, attributed
--     by the student's first-touch link.
--
--   marketing_country_breakdown(since, until)  students, parents, tutors
--     and paid class joins per sign-up country (ISO-2; full names folded).
--
--   campaign_codes.kind gains 'individual'.
--
-- Dev/test accounts excluded throughout. Service role only. Idempotent.

begin;

-- ---------------------------------------------------------------------
-- Link kind: individual
-- ---------------------------------------------------------------------
alter table public.campaign_codes drop constraint if exists campaign_codes_kind_check;
alter table public.campaign_codes
  add constraint campaign_codes_kind_check
  check (kind in ('social', 'campaign', 'creator', 'ugc', 'school_lead', 'individual'));

-- ---------------------------------------------------------------------
-- Country normalisation: 'TT', 'tt', 'Trinidad and Tobago' -> 'TT'
-- ---------------------------------------------------------------------
create or replace function public.marketing_country_code(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p is null or btrim(p) = '' then null
    when length(btrim(p)) = 2 then upper(btrim(p))
    else case lower(btrim(p))
      when 'trinidad and tobago' then 'TT'
      when 'trinidad & tobago'   then 'TT'
      when 'trinidad'            then 'TT'
      when 'jamaica'             then 'JM'
      when 'guyana'              then 'GY'
      when 'barbados'            then 'BB'
      when 'bahamas'             then 'BS'
      when 'the bahamas'         then 'BS'
      when 'grenada'             then 'GD'
      when 'saint lucia'         then 'LC'
      when 'st lucia'            then 'LC'
      when 'st. lucia'           then 'LC'
      when 'antigua and barbuda' then 'AG'
      when 'dominica'            then 'DM'
      when 'belize'              then 'BZ'
      when 'suriname'            then 'SR'
      when 'united states'       then 'US'
      when 'usa'                 then 'US'
      when 'canada'              then 'CA'
      when 'united kingdom'      then 'GB'
      when 'uk'                  then 'GB'
      else upper(btrim(p))
    end
  end;
$$;

-- ---------------------------------------------------------------------
-- Timeline for the range charts
-- ---------------------------------------------------------------------
create or replace function public.marketing_growth_events()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with live as (
    select distinct e.student_id, e.group_id
      from group_enrollments e
     where e.status in ('ACTIVE', 'GRACE', 'SECURED')
       and e.payment_status in ('PAID', 'PARTIALLY_REFUNDED')
  ),
  last_enrol as (
    select distinct on (e.student_id, e.group_id)
           e.student_id, e.group_id,
           coalesce(e.cancelled_at, e.current_period_end, e.updated_at) as stopped_at
      from group_enrollments e
     order by e.student_id, e.group_id, e.updated_at desc nulls last
  ),
  joins as (
    select pj.paid_at,
           pj.status,
           (pj.status <> 'refunded' and l.student_id is not null) as active,
           case
             when pj.status = 'refunded' then coalesce(pj.refunded_at, pj.paid_at)
             when l.student_id is not null then null
             else greatest(pj.paid_at, coalesce(le.stopped_at, pj.paid_at))
           end as ended_at,
           sp.period_end as first_period_end
      from paid_joins pj
      join profiles p on p.id = pj.student_id
      left join live l        on l.student_id = pj.student_id and l.group_id = pj.group_id
      left join last_enrol le on le.student_id = pj.student_id and le.group_id = pj.group_id
      left join subscription_payments sp on sp.id = pj.first_payment_id
     where not coalesce(p.is_dev_account, false)
  )
  select jsonb_build_object(
    'signups', coalesce((
      select jsonb_agg(jsonb_build_array(p.role, p.created_at) order by p.created_at)
        from profiles p
       where not coalesce(p.is_dev_account, false)
         and p.role in ('student', 'parent', 'tutor')
    ), '[]'::jsonb),
    'joins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'paid_at', j.paid_at,
               'status', j.status,
               'active', j.active,
               'ended_at', j.ended_at,
               'first_period_end', j.first_period_end
             ) order by j.paid_at)
        from joins j
    ), '[]'::jsonb),
    'generated_at', now()
  );
$$;

-- ---------------------------------------------------------------------
-- Per-link joins: paid (with active) and free
-- ---------------------------------------------------------------------
create or replace function public.campaign_link_join_stats(
  p_since timestamptz default null,
  p_until timestamptz default null
)
returns table (code text, paid_joins bigint, confirmed bigint, pending bigint,
               active_paid bigint, free_joins bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with live as (
    select distinct e.student_id, e.group_id
      from group_enrollments e
     where e.status in ('ACTIVE', 'GRACE', 'SECURED')
       and e.payment_status in ('PAID', 'PARTIALLY_REFUNDED')
  ),
  paid as (
    select lower(pj.source_code) as code,
           count(*) filter (where pj.status <> 'refunded')                          as paid_joins,
           count(*) filter (where pj.status = 'confirmed')                          as confirmed,
           count(*) filter (where pj.status = 'pending')                            as pending,
           count(*) filter (where pj.status <> 'refunded' and l.student_id is not null) as active_paid
      from paid_joins pj
      join profiles p on p.id = pj.student_id
      left join live l on l.student_id = pj.student_id and l.group_id = pj.group_id
     where pj.source_code is not null
       and not coalesce(p.is_dev_account, false)
       and (p_since is null or pj.paid_at >= p_since)
       and (p_until is null or pj.paid_at <  p_until)
     group by lower(pj.source_code)
  ),
  free as (
    select lower(p.first_touch ->> 'ref') as code, count(*) as free_joins
      from group_members gm
      join profiles p on p.id = gm.user_id
     where gm.status = 'approved'
       and p.first_touch ->> 'ref' is not null
       and not coalesce(p.is_dev_account, false)
       and not exists (select 1 from paid_joins pj
                        where pj.student_id = gm.user_id and pj.group_id = gm.group_id)
       and (p_since is null or gm.joined_at >= p_since)
       and (p_until is null or gm.joined_at <  p_until)
     group by lower(p.first_touch ->> 'ref')
  )
  select coalesce(paid.code, free.code),
         coalesce(paid.paid_joins, 0),
         coalesce(paid.confirmed, 0),
         coalesce(paid.pending, 0),
         coalesce(paid.active_paid, 0),
         coalesce(free.free_joins, 0)
    from paid
    full join free on free.code = paid.code;
$$;

-- ---------------------------------------------------------------------
-- Country breakdown
-- ---------------------------------------------------------------------
create or replace function public.marketing_country_breakdown(
  p_since timestamptz default null,
  p_until timestamptz default null
)
returns table (country text, students bigint, parents bigint, tutors bigint,
               paid_joins bigint, active_paid bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with people as (
    select p.id, p.role, marketing_country_code(p.country) as country
      from profiles p
     where not coalesce(p.is_dev_account, false)
       and p.role in ('student', 'parent', 'tutor')
       and (p_since is null or p.created_at >= p_since)
       and (p_until is null or p.created_at <  p_until)
  ),
  live as (
    select distinct e.student_id, e.group_id
      from group_enrollments e
     where e.status in ('ACTIVE', 'GRACE', 'SECURED')
       and e.payment_status in ('PAID', 'PARTIALLY_REFUNDED')
  ),
  joins as (
    select marketing_country_code(p.country) as country,
           count(*) as paid_joins,
           count(*) filter (where l.student_id is not null) as active_paid
      from paid_joins pj
      join profiles p on p.id = pj.student_id
      left join live l on l.student_id = pj.student_id and l.group_id = pj.group_id
     where pj.status <> 'refunded'
       and not coalesce(p.is_dev_account, false)
       and (p_since is null or pj.paid_at >= p_since)
       and (p_until is null or pj.paid_at <  p_until)
     group by 1
  ),
  roles as (
    select country,
           count(*) filter (where role = 'student') as students,
           count(*) filter (where role = 'parent')  as parents,
           count(*) filter (where role = 'tutor')   as tutors
      from people
     group by 1
  )
  -- Null country is keyed as '' so the full join can hash it; the API shows it as "Unknown".
  select nullif(coalesce(r.country, j.country), ''),
         coalesce(r.students, 0), coalesce(r.parents, 0), coalesce(r.tutors, 0),
         coalesce(j.paid_joins, 0), coalesce(j.active_paid, 0)
    from (select coalesce(country, '') as country, students, parents, tutors from roles) r
    full join (select coalesce(country, '') as country, paid_joins, active_paid from joins) j
      on j.country = r.country;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.marketing_growth_events()',
    'public.campaign_link_join_stats(timestamptz, timestamptz)',
    'public.marketing_country_breakdown(timestamptz, timestamptz)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

commit;
