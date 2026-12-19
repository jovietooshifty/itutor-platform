'use client';

import { useEffect, useState } from 'react';
import { formatDate, formatTtd } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ErrorBox, Modal, btnDanger, btnSecondary, inputCls } from './Modal';

/** Refund one invoice from a subscription's payment history. */
export default function RefundModal({
  invoice,
  studentName,
  onClose,
  onDone,
}: {
  invoice: { stripe_invoice_id: string; paid_at: string; student_paid_ttd: number };
  studentName: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [mode, setMode] = useState<'full' | 'part'>('full');
  const [part, setPart] = useState('');
  const [reason, setReason] = useState('');
  const [refundable, setRefundable] = useState<number | null>(null);
  const [effect, setEffect] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const amount = mode === 'full' ? refundable ?? 0 : Number(part);
  const validAmount = Number.isFinite(amount) && amount > 0 && refundable != null && amount <= refundable;

  useEffect(() => {
    if (refundable != null && !validAmount) {
      setEffect(null);
      return;
    }
    const h = setTimeout(async () => {
      try {
        const r = await financeFetch<{ refundable: number; effect: string }>('/api/admin/finance/refunds/preview', {
          method: 'POST',
          body: JSON.stringify({ invoiceId: invoice.stripe_invoice_id, amount: refundable == null ? 0 : amount }),
        });
        setRefundable(r.refundable);
        setEffect(refundable == null ? null : r.effect);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    }, refundable == null ? 0 : 300);
    return () => clearTimeout(h);
  }, [invoice.stripe_invoice_id, amount, refundable, validAmount]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await financeFetch<{ effect: string; status: string }>('/api/admin/finance/refunds', {
        method: 'POST',
        body: JSON.stringify({ invoiceId: invoice.stripe_invoice_id, amount, reason }),
      });
      onDone(`Refunded ${formatTtd(amount)} to ${studentName}${r.status === 'pending' ? ' (pending at Stripe)' : ''}. ${r.effect}.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Modal
      title="Refund invoice"
      subtitle={`${studentName} · paid ${formatDate(invoice.paid_at)} · ${formatTtd(invoice.student_paid_ttd)}`}
      onClose={onClose}
      busy={busy}
    >
      <div className="space-y-4">
        <p className="text-xs text-gray-500">
          Refunds in Stripe <strong>test mode</strong>. Can still be refunded: {refundable == null ? '…' : formatTtd(refundable)}
        </p>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700">Amount</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={mode === 'full'} onChange={() => setMode('full')} />
            Full amount {refundable != null && `(${formatTtd(refundable)})`}
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <input type="radio" checked={mode === 'part'} onChange={() => setMode('part')} />
            Part amount
            {mode === 'part' && (
              <input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={part}
                onChange={(e) => setPart(e.target.value)}
                aria-label="Part amount in TT$"
                className="w-32 rounded-lg border border-gray-300 px-2 py-1"
              />
            )}
          </label>
        </fieldset>

        <label className="block">
          <span className="text-sm font-medium text-gray-700">Reason</span>
          <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Class cancelled by tutor" />
        </label>

        {effect && validAmount && (
          <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
            <span className="font-medium text-gray-800">Tutor’s money: </span>
            {effect}
          </div>
        )}

        <ErrorBox>{error}</ErrorBox>

        {confirming ? (
          <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p>
              Refund <strong>{formatTtd(amount)}</strong> to <strong>{studentName}</strong> in Stripe test mode? This cannot be undone.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={btnSecondary}>Back</button>
              <button type="button" onClick={submit} disabled={busy} className={btnDanger}>{busy ? 'Refunding…' : 'Yes, refund it'}</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
            <button type="button" disabled={!validAmount || reason.trim().length < 3} onClick={() => setConfirming(true)} className={btnDanger}>
              Refund…
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
