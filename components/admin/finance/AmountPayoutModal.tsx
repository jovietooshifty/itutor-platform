'use client';

import { useEffect, useState } from 'react';
import { type Currency, formatDate, formatMoney } from '@/lib/finance/money';
import { RECORDED_METHODS } from '@/lib/finance/payouts';
import { financeFetch } from './financeFetch';
import { ErrorBox, Modal, btnPrimary, btnSecondary, inputCls } from './Modal';
import TutorPicker, { type PickedTutor } from './TutorPicker';

export type AmountKind = 'one_off' | 'part' | 'recorded';

const TITLES: Record<AmountKind, { title: string; subtitle: string; confirm: string }> = {
  one_off: {
    title: 'One-off payout',
    subtitle: 'Any amount, in either currency. Anything above what they are owed in that currency is saved as an advance and taken off their next payout.',
    confirm: 'Prepare payout',
  },
  part: {
    title: 'Part payment',
    subtitle: 'Pays their oldest open lines in that currency first. The rest keep their own due dates.',
    confirm: 'Prepare part payment',
  },
  recorded: {
    title: 'Record a payout made elsewhere',
    subtitle: 'Money already paid outside the bank batch, in either currency. Saved as Sent and clears their oldest open lines in that currency.',
    confirm: 'Record as sent',
  },
};

type Balance = {
  tutor: { id: string; name: string; bank: Record<Currency, string | null>; bankMissing: Partial<Record<Currency, string>> };
  payoutCurrency: Currency;
  owed: Record<Currency, number>;
  advance: Record<Currency, number>;
  onHold: boolean;
  lines: { id: string; due_date: string; class_name: string | null; student_name: string | null; currency: Currency; remaining: number; amount_missing: boolean }[];
};

function previewAllocation(lines: Balance['lines'], amount: number) {
  let left = Math.round(amount * 100) / 100;
  const out: { line: Balance['lines'][number]; take: number }[] = [];
  for (const l of lines) {
    if (left <= 0) break;
    if (l.amount_missing || l.remaining <= 0) continue;
    const take = Math.min(left, l.remaining);
    out.push({ line: l, take });
    left = Math.round((left - take) * 100) / 100;
  }
  return { out, leftover: left };
}

export default function AmountPayoutModal({
  kind,
  initialTutor,
  today,
  onClose,
  onDone,
}: {
  kind: AmountKind;
  initialTutor?: PickedTutor | null;
  today: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [tutor, setTutor] = useState<PickedTutor | null>(initialTutor ?? null);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [currency, setCurrency] = useState<Currency>('TTD');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = TITLES[kind];

  useEffect(() => {
    setBalance(null);
    if (!tutor) return;
    financeFetch<Balance>(`/api/admin/finance/tutors/${tutor.id}/balance`)
      .then((b) => {
        setBalance(b);
        setCurrency(b.payoutCurrency);
      })
      .catch((e) => setError((e as Error).message));
  }, [tutor]);

  const n = Number(amount);
  const linesInCurrency = (balance?.lines ?? []).filter((l) => l.currency === currency);
  const owed = balance?.owed[currency] ?? 0;
  const valid = tutor && Number.isFinite(n) && n > 0 && (kind !== 'recorded' || (method && paidOn));
  const alloc = balance && valid ? previewAllocation(linesInCurrency, n) : null;
  const tooMuch = kind === 'part' && balance && n > owed;
  const blockedByHold = kind !== 'recorded' && balance?.onHold;
  const noBank = kind !== 'recorded' && balance && !balance.tutor.bank[currency];

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await financeFetch<any>('/api/admin/finance/payouts/amount', {
        method: 'POST',
        body: JSON.stringify({ kind, tutorId: tutor!.id, currency, amount: n, method: method || null, paidOn, note }),
      });
      onDone(
        kind === 'recorded'
          ? `Recorded ${formatMoney(n, currency)} paid to ${tutor!.name}. ${r.linesCovered || 'No'} line(s) cleared.`
          : `Prepared ${formatMoney(n, currency)} for ${tutor!.name}. Pay it at the bank, then mark it sent.` +
              (r.advanceCreated ? ` ${formatMoney(r.advanceCreated, currency)} will be saved as an advance once sent.` : '')
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Modal title={t.title} subtitle={t.subtitle} onClose={onClose} busy={busy}>
      <div className="space-y-4">
        {!tutor ? (
          <TutorPicker onPick={setTutor} className="relative w-full" placeholder="Pick a tutor…" />
        ) : (
          <div className="flex items-start justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
            <div>
              <div className="font-semibold text-gray-900">
                {tutor.name} {balance && <span className="font-normal text-gray-500">· paid in {balance.payoutCurrency}</span>}
              </div>
              {balance ? (
                <div className="text-gray-600">
                  Owed in {currency} {formatMoney(owed, currency)} · Advance {formatMoney(balance.advance[currency], currency)} · {currency} bank{' '}
                  {balance.tutor.bank[currency] ? `****${balance.tutor.bank[currency]}` : <span className="text-red-600">missing</span>}
                </div>
              ) : (
                <div className="text-gray-400">Loading…</div>
              )}
            </div>
            {!initialTutor && (
              <button type="button" onClick={() => setTutor(null)} className="text-xs text-gray-600 underline">Change</button>
            )}
          </div>
        )}

        {blockedByHold && <ErrorBox>This tutor is on hold. Release the hold on Wallets before paying them.</ErrorBox>}
        {noBank && (
          <ErrorBox>
            No {currency} bank details for this tutor ({balance!.tutor.bankMissing[currency] ?? 'account number missing'}). A {currency} payout cannot be prepared.
          </ErrorBox>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className={inputCls}>
              <option value="TTD">TTD</option>
              <option value="USD">USD</option>
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">Amount ({currency})</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </label>
          {kind === 'recorded' && (
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Date paid</span>
              <input type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={inputCls} />
            </label>
          )}
        </div>

        {kind === 'recorded' && (
          <fieldset>
            <legend className="text-sm font-medium text-gray-700">How it was paid</legend>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {RECORDED_METHODS.map((m) => (
                <label key={m.value} className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ${method === m.value ? 'bg-emerald-50 ring-fin-green' : 'ring-gray-200'}`}>
                  <input type="radio" name="method" value={m.value} checked={method === m.value} onChange={() => setMethod(m.value)} />
                  {m.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <label className="block">
          <span className="text-sm font-medium text-gray-700">Note (optional)</span>
          <input type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
        </label>

        {alloc && (
          <div className="rounded-lg border border-gray-200 p-3 text-sm">
            {tooMuch ? (
              <p className="text-red-700">That is more than the {formatMoney(owed, currency)} owed in {currency}. Use a one-off payout to pay more.</p>
            ) : (
              <>
                <p className="font-medium text-gray-800">This covers, oldest first ({currency} lines only):</p>
                {alloc.out.length === 0 ? (
                  <p className="text-gray-500">No open {currency} lines.</p>
                ) : (
                  <ul className="mt-1 space-y-0.5 text-gray-700">
                    {alloc.out.slice(0, 8).map(({ line, take }) => (
                      <li key={line.id}>
                        Due {formatDate(line.due_date)} · {line.class_name || 'Class'}
                        {line.student_name ? ` – ${line.student_name}` : ''}: {formatMoney(take, currency)}
                        {take < line.remaining && <span className="text-gray-500"> (part; {formatMoney(line.remaining - take, currency)} stays open)</span>}
                      </li>
                    ))}
                    {alloc.out.length > 8 && <li className="text-gray-500">+{alloc.out.length - 8} more</li>}
                  </ul>
                )}
                {alloc.leftover > 0 && kind !== 'part' && (
                  <p className="mt-2 text-amber-800">{formatMoney(alloc.leftover, currency)} more than owed: saved as an advance and taken off their next {currency} payout.</p>
                )}
              </>
            )}
          </div>
        )}

        <ErrorBox>{error}</ErrorBox>

        {confirming ? (
          <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p>
              {kind === 'recorded'
                ? `Record ${formatMoney(n, currency)} as already paid to ${tutor?.name}${method ? ` by ${RECORDED_METHODS.find((m) => m.value === method)?.label}` : ''} on ${formatDate(paidOn)}?`
                : `Prepare ${formatMoney(n, currency)} for ${tutor?.name}? Nothing is sent: you pay it at the bank, then mark it sent.`}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={btnSecondary}>Back</button>
              <button type="button" onClick={submit} disabled={busy} className={btnPrimary}>{busy ? 'Saving…' : 'Yes, ' + t.confirm.toLowerCase()}</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
            <button type="button" disabled={!valid || !!tooMuch || !!blockedByHold || !!noBank || !balance} onClick={() => setConfirming(true)} className={btnPrimary}>
              {t.confirm}…
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
