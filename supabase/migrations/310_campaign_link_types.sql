-- =====================================================================
-- 310: attribution link types, owners and the per-link report
-- =====================================================================
-- Marketing Admin Account Spec, "Attribution links". Links (campaign_codes,
-- mig 267) were social-only. Marketing needs links for school leads, content
-- creators, UGC creators and campaigns, reported with signups by account type.
--
--   kind        social | campaign | creator | ugc | school_lead
--               school_lead joins count toward that lead's payout; every other
--               kind counts toward the marketing lead's general total. Both
--               count toward the 5,000-join target.
--   owner_name  who the link belongs to: the creator, the school lead.
--   campaign    free-text campaign name, for filtering and export.
--
--   campaign_link_report(p_since, p_until) — one row per link:
--     clicks, visitors  as campaign_link_stats (mig 267), in [since, until)
--     signups_*         accounts whose FIRST touch was the link, created in
--                       [since, until), by role. Dev/test accounts excluded.
--   Paid joins per link arrive with migration 311 (paid_join_link_stats).
--
-- Idempotent.

begin;

alter table public.campaign_codes
  add column if not exists owner_name text
    check (owner_name is null or length(owner_name) between 1 and 120),
  add column if not exists campaign text
    check (campaign is null or length(campaign) between 1 and 120);

update public.campaign_codes
   set kind = 'social'
 where kind is null or kind not in ('social', 'campaign', 'creator', 'ugc', 'school_lead');

alter table public.campaign_codes drop constraint if exists campaign_codes_kind_check;
alter table public.campaign_codes
  add constraint campaign_codes_kind_check
  check (kind in ('social', 'campaign', 'creator', 'ugc', 'school_lead'));

create index if not exists campaign_codes_kind_idx on public.campaign_codes (kind);

create or replace function public.campaign_link_report(
  p_since timestamptz default null,
  p_until timestamptz default null
)
returns table (
  code             text,
  clicks           bigint,
  visitors         bigint,
  signups          bigint,
  signups_student  bigint,
  signups_parent   bigint,
  signups_tutor    bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with clicks as (
    select e.props->>'code' as code,
           count(*) as clicks,
           count(distinct e.anon_id) as visitors
    from public.product_events e
    where e.event = 'ref_click'
      and (p_since is null or e.created_at >= p_since)
      and (p_until is null or e.created_at <  p_until)
    group by 1
  ),
  signups as (
    select lower(p.first_touch->>'ref') as code,
           count(*) as signups,
           count(*) filter (where p.role = 'student') as s_student,
           count(*) filter (where p.role = 'parent')  as s_parent,
           count(*) filter (where p.role = 'tutor')   as s_tutor
    from public.profiles p
    where p.first_touch ? 'ref'
      and not coalesce(p.is_dev_account, false)
      and (p_since is null or p.created_at >= p_since)
      and (p_until is null or p.created_at <  p_until)
    group by 1
  )
  select c.code,
         coalesce(k.clicks, 0),
         coalesce(k.visitors, 0),
         coalesce(s.signups, 0),
         coalesce(s.s_student, 0),
         coalesce(s.s_parent, 0),
         coalesce(s.s_tutor, 0)
  from public.campaign_codes c
  left join clicks  k on k.code = c.code
  left join signups s on s.code = c.code;
$$;

comment on function public.campaign_link_report(timestamptz, timestamptz) is
  'Per-link clicks, visitors and first-touch signups by role in [since, until). '
  'Service role only; called by /api/admin/campaign-links?view=links.';

revoke all on function public.campaign_link_report(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.campaign_link_report(timestamptz, timestamptz) to service_role;

commit;
