// Mercury import, matching and manual matches. Server only.
// No Mercury API, no Mercury credentials: rows come from an uploaded CSV.
//
// When a deposit is matched to a payment line, the line remembers the day
// the money landed and — if none of it is in a payout yet — its due date is
// moved to pay-by days (14) after that day. Unmatching puts it back to 14
// days after the student paid.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { FinanceActor } from './access';
import { logFinanceActivity } from './activity';
import { toTtDate } from './commission';
import { type MatchPayment, type BankTxn, autoMatch, MATCH_WINDOW_DAYS } from './mercury';
import { addDays } from './payouts';
import { loadRules } from './rulesStore';

type Admin = SupabaseClient<any, 'public', any>;

export class MercuryError extends Error {
  name = 'RefundError'; // shown to the admin as a 400
}

export function paymentCandidates(l: {
  student_paid_ttd: number | null;
  student_paid_usd: number | null;
  usd_net: number | null;
  paid_currency: string;
}): MatchPayment['candidates'] {
  const c: MatchPayment['candidates'] = [];
  if (l.student_paid_usd != null) c.push({ currency: 'USD', amount: Number(l.student_paid_usd) });
  if (l.usd_net != null) c.push({ currency: 'USD', amount: Number(l.usd_net) });
  if (l.student_paid_ttd != null) c.push({ currency: 'TTD', amount: Number(l.student_paid_ttd) });
  return c;
}

async function setLanding(admin: Admin, lineId: string, txn: { id: string; posted_date: string } | null, payByDays: number) {
  const { data: l } = await admin
    .from('fin_payment_lines')
    .select('id, paid_at, allocated_amount, payout_status')
    .eq('id', lineId)
    .maybeSingle();
  if (!l) return;
  const movable = Number((l as any).allocated_amount) === 0 && (l as any).payout_status === 'scheduled';
  const update: Record<string, unknown> = { bank_txn_id: txn?.id ?? null, landed_on: txn?.posted_date ?? null };
  if (movable) {
    update.due_date = txn ? addDays(txn.posted_date, payByDays) : addDays(toTtDate((l as any).paid_at), payByDays);
  }
  const { error } = await admin.from('fin_payment_lines').update(update).eq('id', lineId);
  if (error) throw new Error(error.message);
}

export async function importMercuryCsv(admin: Admin, actor: FinanceActor, filename: string, txns: BankTxn[], skipped: number) {
  const { data: imp, error } = await admin
    .from('fin_bank_imports')
    .insert({ filename: filename.slice(0, 200), row_count: txns.length + skipped, skipped, created_by: actor.id })
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  let newCount = 0;
  for (let i = 0; i < txns.length; i += 200) {
    const chunk = txns.slice(i, i + 200).map((t) => ({
      import_id: (imp as any).id,
      row_hash: t.hash,
      posted_date: t.postedDate,
      amount: t.amount,
      currency: t.currency,
      description: t.description || null,
      reference: t.reference,
      status: t.status,
      raw: t.raw,
    }));
    const { data, error: iErr } = await admin
      .from('fin_bank_transactions')
      .upsert(chunk, { onConflict: 'row_hash', ignoreDuplicates: true })
      .select('id');
    if (iErr) throw new Error(iErr.message);
    newCount += (data ?? []).length;
  }
  await admin.from('fin_bank_imports').update({ new_count: newCount }).eq('id', (imp as any).id);

  const matched = await runAutoMatch(admin);
  await logFinanceActivity(admin, actor, {
    action: 'mercury.import',
    entityType: 'bank_import',
    entityId: (imp as any).id,
    after: { filename, rows: txns.length, skipped, new_count: newCount, matched },
  });
  return { importId: (imp as any).id as string, rows: txns.length, skipped, newCount, matched };
}

/** Matches every unmatched deposit it can. Returns how many were matched. */
export async function runAutoMatch(admin: Admin): Promise<number> {
  const { data: deposits, error } = await admin
    .from('fin_bank_transactions')
    .select('id, posted_date, amount, currency')
    .gt('amount', 0)
    .is('matched_line_id', null)
    .limit(5000);
  if (error) throw new Error(error.message);
  if (!deposits?.length) return 0;

  const dates = (deposits as any[]).map((d) => d.posted_date).sort();
  const since = addDays(dates[0], -MATCH_WINDOW_DAYS);
  const { data: lines, error: lErr } = await admin
    .from('fin_payment_lines')
    .select('id, paid_at, student_paid_ttd, student_paid_usd, usd_net, paid_currency')
    .is('bank_txn_id', null)
    .neq('payout_status', 'cancelled')
    .gte('paid_at', `${since}T00:00:00Z`)
    .limit(20000);
  if (lErr) throw new Error(lErr.message);

  const pairs = autoMatch(
    ((lines ?? []) as any[]).map((l) => ({ id: l.id, paidDate: toTtDate(l.paid_at), candidates: paymentCandidates(l) })),
    (deposits as any[]).map((d) => ({ id: d.id, postedDate: d.posted_date, amount: Number(d.amount), currency: d.currency }))
  );
  const rules = await loadRules(admin);
  const byId = new Map((deposits as any[]).map((d) => [d.id, d]));
  let n = 0;
  for (const p of pairs) {
    // Claim the deposit first; the unique index on matched_line_id stops a
    // line being matched twice even if two imports run at once.
    const { data: claimed, error: cErr } = await admin
      .from('fin_bank_transactions')
      .update({ matched_line_id: p.paymentId, match_type: 'auto', matched_at: new Date().toISOString() })
      .eq('id', p.depositId)
      .is('matched_line_id', null)
      .select('id');
    if (cErr || !claimed?.length) continue;
    await setLanding(admin, p.paymentId, byId.get(p.depositId), rules.payByDays);
    n += 1;
  }
  return n;
}

export async function manualMatch(admin: Admin, actor: FinanceActor, txnId: string, lineId: string) {
  const [{ data: txn }, { data: line }] = await Promise.all([
    admin.from('fin_bank_transactions').select('id, posted_date, amount, currency, matched_line_id').eq('id', txnId).maybeSingle(),
    admin.from('fin_payment_lines').select('id, bank_txn_id, payout_status').eq('id', lineId).maybeSingle(),
  ]);
  if (!txn) throw new MercuryError('Deposit not found.');
  if (!line) throw new MercuryError('Payment not found.');
  if ((txn as any).matched_line_id) throw new MercuryError('That deposit is already matched. Unmatch it first.');
  if ((line as any).bank_txn_id) throw new MercuryError('That payment is already matched to another deposit.');
  if (Number((txn as any).amount) <= 0) throw new MercuryError('Only money coming in can be matched to a payment.');

  const { data: claimed, error } = await admin
    .from('fin_bank_transactions')
    .update({ matched_line_id: lineId, match_type: 'manual', matched_by: actor.id, matched_at: new Date().toISOString() })
    .eq('id', txnId)
    .is('matched_line_id', null)
    .select('id');
  if (error) throw new MercuryError(error.message.includes('duplicate') ? 'That payment is already matched.' : error.message);
  if (!claimed?.length) throw new MercuryError('That deposit was just matched by someone else. Reload.');
  const rules = await loadRules(admin);
  await setLanding(admin, lineId, txn as any, rules.payByDays);
  await logFinanceActivity(admin, actor, {
    action: 'mercury.match',
    entityType: 'line',
    entityId: lineId,
    after: { txn_id: txnId, posted_date: (txn as any).posted_date, amount: (txn as any).amount, currency: (txn as any).currency },
  });
}

export async function unmatch(admin: Admin, actor: FinanceActor, txnId: string) {
  const { data: txn } = await admin.from('fin_bank_transactions').select('id, matched_line_id').eq('id', txnId).maybeSingle();
  if (!txn || !(txn as any).matched_line_id) throw new MercuryError('That deposit is not matched.');
  const lineId = (txn as any).matched_line_id as string;
  const { error } = await admin
    .from('fin_bank_transactions')
    .update({ matched_line_id: null, match_type: null, matched_by: null, matched_at: null })
    .eq('id', txnId);
  if (error) throw new Error(error.message);
  const rules = await loadRules(admin);
  await setLanding(admin, lineId, null, rules.payByDays);
  await logFinanceActivity(admin, actor, { action: 'mercury.unmatch', entityType: 'line', entityId: lineId, after: { txn_id: txnId } });
}
