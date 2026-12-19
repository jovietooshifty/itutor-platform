'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/lib/finance/money';
import type { DiscountCarrier, PayoutRules, RefundRule } from '@/lib/finance/refunds';
import { financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, NoticeBox, btnPrimary } from './Modal';

const CARRIER_LABEL: Record<DiscountCarrier, string> = {
  itutor: 'iTutor — the tutor still gets the full class price',
  tutor: 'Tutor — the discount comes off the tutor’s class price',
};
const REFUND_LABEL: Record<RefundRule, string> = {
  advance: 'Take it off their next payout (saved as an advance)',
  absorb: 'iTutor absorbs it — the tutor keeps the money',
};

export default function RulesView() {
  const [data, setData] = useState<{ rules: PayoutRules; updatedAt: string | null; history: any[] } | null>(null);
  const [carrier, setCarrier] = useState<DiscountCarrier>('itutor');
  const [refund, setRefund] = useState<RefundRule>('advance');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await financeFetch<{ rules: PayoutRules; updatedAt: string | null; history: any[] }>('/api/admin/finance/rules');
      setData(d);
      setCarrier(d.rules.discountCarrier);
      setRefund(d.rules.refundAfterPayout);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const changed = data && (carrier !== data.rules.discountCarrier || refund !== data.rules.refundAfterPayout);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-fin-navy">Payout rules</h2>
        <p className="text-sm text-gray-500">Rules for how tutor pay is worked out. Every change is logged.</p>
      </div>
      <ErrorBox>{error}</ErrorBox>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>

      {data && (
        <section className="space-y-5 rounded-2xl border border-gray-200 bg-white p-5">
          <div>
            <h3 className="font-semibold text-gray-900">Pay-by days</h3>
            <p className="mt-1 text-sm text-gray-700">
              Tutors are owed each payment <strong>{data.rules.payByDays} days</strong> after the student paid.
            </p>
            <p className="text-xs text-gray-500">Read only.</p>
          </div>

          <fieldset>
            <legend className="font-semibold text-gray-900">Who carries a student discount</legend>
            <p className="text-xs text-gray-500">Applies to payments recorded from now on. Company-funded credits are always carried by iTutor.</p>
            <div className="mt-2 space-y-2">
              {(Object.keys(CARRIER_LABEL) as DiscountCarrier[]).map((k) => (
                <label key={k} className={`flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1 ${carrier === k ? 'bg-emerald-50 ring-fin-green' : 'ring-gray-200'}`}>
                  <input type="radio" name="carrier" checked={carrier === k} onChange={() => setCarrier(k)} className="mt-0.5" />
                  <span>{CARRIER_LABEL[k]}{k === 'itutor' && <span className="text-gray-500"> (default)</span>}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="font-semibold text-gray-900">Refund after the tutor was paid</legend>
            <p className="text-xs text-gray-500">If the tutor has not been paid yet, the refund always reduces or removes their open line.</p>
            <div className="mt-2 space-y-2">
              {(Object.keys(REFUND_LABEL) as RefundRule[]).map((k) => (
                <label key={k} className={`flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1 ${refund === k ? 'bg-emerald-50 ring-fin-green' : 'ring-gray-200'}`}>
                  <input type="radio" name="refund" checked={refund === k} onChange={() => setRefund(k)} className="mt-0.5" />
                  <span>{REFUND_LABEL[k]}{k === 'advance' && <span className="text-gray-500"> (default)</span>}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-gray-500">{data.updatedAt ? `Last changed ${formatDateTime(data.updatedAt)}` : ''}</span>
            <button type="button" disabled={!changed} onClick={() => setConfirming(true)} className={btnPrimary}>Save rules</button>
          </div>
        </section>
      )}

      {data && data.history.length > 0 && (
        <section className="rounded-2xl border border-gray-200 bg-white">
          <header className="border-b border-gray-100 px-5 py-3"><h3 className="font-semibold text-fin-navy">Changes</h3></header>
          <ul className="divide-y divide-gray-100 text-sm">
            {data.history.map((h) => (
              <li key={h.id} className="px-5 py-2">
                <span className="text-gray-500">{formatDateTime(h.created_at)} · {h.actor_email ?? 'unknown'}</span>
                <div>
                  {h.before?.discount_carrier !== h.after?.discount_carrier && (
                    <div>Discount carried by: {h.before?.discount_carrier} → <strong>{h.after?.discount_carrier}</strong></div>
                  )}
                  {h.before?.refund_after_payout !== h.after?.refund_after_payout && (
                    <div>Refund after payout: {h.before?.refund_after_payout} → <strong>{h.after?.refund_after_payout}</strong></div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {confirming && (
        <ConfirmDialog
          title="Save payout rules"
          confirmLabel="Save"
          onClose={() => setConfirming(false)}
          message={
            <ul className="list-disc space-y-1 pl-5">
              <li>Student discount: {CARRIER_LABEL[carrier]}</li>
              <li>Refund after payout: {REFUND_LABEL[refund]}</li>
            </ul>
          }
          onConfirm={async () => {
            await financeFetch('/api/admin/finance/rules', { method: 'POST', body: JSON.stringify({ discountCarrier: carrier, refundAfterPayout: refund }) });
            setConfirming(false);
            setNotice('Payout rules saved.');
            await load();
          }}
        />
      )}
    </div>
  );
}
