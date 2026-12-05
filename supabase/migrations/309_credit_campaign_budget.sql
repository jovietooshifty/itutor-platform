-- =====================================================================
-- 309: campaign code TT$ budget and per-account limit
-- =====================================================================
-- Marketing Admin Account Spec, "Campaign credit codes":
--   * budget_ttd       — total TT$ a campaign may hand out. Checked inside
--                        redeem_credit_code while the campaign row is locked,
--                        so simultaneous redemptions cannot overshoot it.
--                        Reversed redemptions give their amount back.
--   * max_per_account  — redemptions one account may make across the whole
--                        campaign (null = no limit beyond once per code).
--   * credit_campaign_budget() — TT$ committed per campaign, for "budget left".
--     A separate function so credit_campaign_stats() keeps its return type.
--
-- redeem_credit_code is the live staging body (mig 269) with the two checks
-- added; new refusal reasons: 'account_limit', 'budget_exhausted'.
-- Idempotent.

begin;

alter table public.credit_campaigns
  add column if not exists budget_ttd numeric(10,2)
    check (budget_ttd is null or budget_ttd > 0),
  add column if not exists max_per_account int
    check (max_per_account is null or max_per_account >= 1);

create or replace function public.redeem_credit_code(p_user uuid, p_code text, p_ip_hash text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s credit_settings;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_profile record;
  v_failures int;
  c credit_codes;
  k credit_campaigns;
  v_count int;
  v_redemption uuid;
  v_grant uuid;
  v_reason text;
begin
  select * into s from credit_settings where id;
  if not found or not s.campaign_codes_enabled then
    return jsonb_build_object('ok', false, 'reason', 'codes_disabled');
  end if;

  select role, coalesce(is_suspended, false) as is_suspended into v_profile from profiles where id = p_user;
  if not found or v_profile.role not in ('student', 'parent') then
    return jsonb_build_object('ok', false, 'reason', 'not_eligible_role');
  end if;
  if v_profile.is_suspended then
    return jsonb_build_object('ok', false, 'reason', 'suspended');
  end if;

  select count(*) into v_failures
    from credit_code_attempts
   where user_id = p_user and not succeeded and reason = 'not_found'
     and attempted_at > now() - interval '15 minutes';
  if v_failures >= s.code_attempt_limit then
    return jsonb_build_object('ok', false, 'reason', 'locked_out');
  end if;

  select * into c from credit_codes where code = v_code for update;
  if not found then
    insert into credit_code_attempts (user_id, ip_hash, code, succeeded, reason)
    values (p_user, p_ip_hash, left(v_code, 32), false, 'not_found');
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  -- Locked too, so a campaign-wide cap holds under concurrent redemptions of
  -- different codes in the same campaign.
  select * into k from credit_campaigns where id = c.campaign_id for update;

  v_reason := case
    when k.status = 'draft' then 'not_found'
    when c.status = 'void' or k.status = 'ended' then 'ended'
    when k.status = 'paused' then 'paused'
    when k.starts_at > now() then 'not_started'
    when k.ends_at is not null and k.ends_at <= now() then 'ended'
    else null
  end;

  if v_reason is null and exists (select 1 from credit_redemptions where code_id = c.id and user_id = p_user) then
    v_reason := 'already_redeemed';
  end if;
  if v_reason is null and c.max_uses is not null and c.use_count >= c.max_uses then
    v_reason := 'already_used';
  end if;
  if v_reason is null and k.max_redemptions is not null then
    select count(*) into v_count from credit_redemptions where campaign_id = k.id and reversed_at is null;
    if v_count >= k.max_redemptions then
      v_reason := 'max_reached';
    end if;
  end if;
  -- 309: per-account limit across the whole campaign. credit_redemptions_once
  -- only stops one account using the SAME code twice, so one account could
  -- redeem every code in a batch.
  if v_reason is null and k.max_per_account is not null then
    select count(*) into v_count
      from credit_redemptions
     where campaign_id = k.id and user_id = p_user and reversed_at is null;
    if v_count >= k.max_per_account then
      v_reason := 'account_limit';
    end if;
  end if;
  -- 309: TT$ budget. The campaign row is locked above, so concurrent
  -- redemptions are serialised here and cannot overshoot it.
  if v_reason is null and k.budget_ttd is not null then
    if (select coalesce(sum(amount_ttd), 0)
          from credit_redemptions
         where campaign_id = k.id and reversed_at is null) + k.value_ttd > k.budget_ttd then
      v_reason := 'budget_exhausted';
    end if;
  end if;
  if v_reason is null and k.eligibility = 'new_accounts' then
    if exists (
      select 1 from subscription_payments
       where (student_id = p_user or payer_id = p_user) and status in ('PAID', 'REFUNDED', 'PARTIALLY_REFUNDED')
    ) or exists (
      select 1 from payments where payer_id = p_user and status in ('succeeded', 'refunded', 'partially_refunded')
    ) then
      v_reason := 'not_eligible';
    end if;
  end if;

  if v_reason is not null then
    insert into credit_code_attempts (user_id, ip_hash, code, succeeded, reason)
    values (p_user, p_ip_hash, left(v_code, 32), false, v_reason);
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  insert into credit_redemptions (code_id, campaign_id, user_id, amount_ttd)
  values (c.id, k.id, p_user, k.value_ttd)
  returning id into v_redemption;

  update credit_codes set use_count = use_count + 1 where id = c.id;

  v_grant := grant_credits(
    p_user,
    k.value_ttd,
    'campaign_code',
    v_redemption,
    0,
    case when k.credit_expiry_days is null then null else now() + make_interval(days => k.credit_expiry_days) end,
    'redemption:' || v_redemption::text,
    'Campaign: ' || k.name
  );

  update credit_redemptions set ledger_id = v_grant where id = v_redemption;

  insert into credit_code_attempts (user_id, ip_hash, code, succeeded, reason)
  values (p_user, p_ip_hash, left(v_code, 32), true, null);

  return jsonb_build_object(
    'ok', true,
    'redemption_id', v_redemption,
    'amount_ttd', k.value_ttd,
    'campaign', k.name,
    'expires_in_days', k.credit_expiry_days
  );
end;
$function$;

create or replace function public.credit_campaign_budget()
returns table (campaign_id uuid, committed_ttd numeric)
language sql
stable
security definer
set search_path = public
as $$
  select k.id,
         coalesce((select sum(r.amount_ttd)
                     from credit_redemptions r
                    where r.campaign_id = k.id and r.reversed_at is null), 0)
    from credit_campaigns k;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.redeem_credit_code(uuid, text, text)',
    'public.credit_campaign_budget()'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

commit;
