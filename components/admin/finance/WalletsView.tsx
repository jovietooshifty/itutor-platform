'use client';

import { useCallback, useEffect, useState } from 'react';
import { type Currency, formatDate, formatMoney, formatPercent, formatTtd } from '@/lib/finance/money';
import { SCHEDULE_LABEL, type PayoutSchedule } from '@/lib/finance/refunds';
import { describeBatches, financeFetch } from './financeFetch';
import { ConfirmDialog, ErrorBox, Modal, NoticeBox, btnPrimary, btnSecondary, inputCls } from './Modal';
import AmountPayoutModal, { type AmountKind } from './AmountPayoutModal';
import { todayTt } from './PayoutsView';
import { TonePill } from './ToneKey';

type M = Record<Currency, number>;

/** TTD and USD side by side, never summed. */
const pair = (m: M) => {
  const parts = (['TTD', 'USD'] as Currency[]).filter((c) => m[c]).map((c) => formatMoney(m[c], c));
  return parts.length ? parts.join(' · ') : '—';
};
const any = (m: M) => m.TTD > 0 || m.USD > 0;

type Wallet = {
  tutorId: string;
  name: string;
  email: string | null;
  payoutCurrency: Currency;
  hasPreparedPayout: boolean;
  hasPartPaidLine: boolean;
  owedOpen: M;
  availableToPay: M;
  overdue: M;
  inPreparedPayouts: M;
  advance: M;
  amountMissing: number;
  paidToDate: M;
  renewals: { date: string; className: string | null; tutorGetsTtd: number }[];
  commission: { rate: number; source: 'exempt' | 'own' | 'standard' | 'none' };
  bank: Record<Currency, { last4: string | null; missing: string | null; bankName: string | null }>;
  schedule: PayoutSchedule;
  minimumPayout: number;
  onHold: boolean;
  holdReason: string | null;
  holdSince: string | null;
  payableLineIds: string[];
};

function commissionText(c: Wallet['commission']) {
  if (c.source === 'exempt') return 'Exempt (0%)';
  if (c.source === 'own') return `Own rate ${formatPercent(c.rate) === '—' ? '0%' : formatPercent(c.rate)}`;
  if (c.source === 'standard') return `Standard ${formatPercent(c.rate)}`;
  return 'Standard (not set, 0%)';
}

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'red' | 'amber' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-gray-500">{label}</dt>
      <dd className={`tabular-nums ${strong ? 'text-base font-semibold text-fin-navy' : ''} ${tone === 'red' ? 'font-semibold text-red-700' : tone === 'amber' ? 'text-amber-800' : ''}`}>{value}</dd>
    </div>
  );
}

export default function WalletsView() {
  const [data, setData] = useState<{ today: string; wallets: Wallet[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [payAll, setPayAll] = useState<Wallet | null>(null);
  const [amountForm, setAmountForm] = useState<{ kind: AmountKind; w: Wallet } | null>(null);
  const [settingsFor, setSettingsFor] = useState<Wallet | null>(null);
  const [holdFor, setHoldFor] = useState<Wallet | null>(null);
  const [releaseFor, setReleaseFor] = useState<Wallet | null>(null);
  const [currencyFor, setCurrencyFor] = useState<{ w: Wallet; to: Currency } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await financeFetch('/api/admin/finance/wallets'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = (data?.wallets ?? []).filter((w) => !q || w.name.toLowerCase().includes(q.toLowerCase()) || (w.email ?? '').toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-fin-navy">Tutor wallets</h2>
          <p className="text-sm text-gray-500">What each tutor is owed, what they have been paid, and how they get paid.</p>
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a tutor…"
          aria-label="Find a tutor"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm sm:w-64"
        />
      </div>
      <ErrorBox>{error}</ErrorBox>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>

      {!data && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {data && shown.length === 0 && <div className="rounded-2xl border border-dashed border-gray-300 bg-white py-10 text-center text-gray-400">No tutors yet.</div>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((w) => (
          <article key={w.tutorId} className={`flex flex-col rounded-2xl border bg-white ${w.onHold ? 'border-amber-300' : any(w.overdue) ? 'border-red-200' : 'border-gray-200'}`}>
            <header className="flex items-start justify-between gap-2 border-b border-gray-100 px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate font-semibold text-gray-900">{w.name}</h3>
                {w.email && <p className="truncate text-xs text-gray-500">{w.email}</p>}
              </div>
              {w.onHold ? <TonePill tone="amber" label="On hold" /> : any(w.overdue) ? <TonePill tone="red" label="Overdue" /> : null}
            </header>

            {w.onHold && (
              <div className="bg-amber-50 px-4 py-2 text-xs text-amber-900">
                On hold since {formatDate(w.holdSince)}: {w.holdReason}
              </div>
            )}

            <dl className="flex-1 divide-y divide-gray-50 px-4 py-2 text-sm">
              <div className="flex items-center justify-between gap-3 py-1">
                <dt className="text-gray-500">Payout currency</dt>
                <dd>
                  <select
                    value={w.payoutCurrency}
                    aria-label={`Payout currency for ${w.name}`}
                    disabled={w.hasPreparedPayout || w.hasPartPaidLine}
                    title={w.hasPreparedPayout ? 'Send or cancel their prepared payout first' : w.hasPartPaidLine ? 'Finish paying their part-paid line first' : undefined}
                    onChange={(e) => setCurrencyFor({ w, to: e.target.value as Currency })}
                    className="rounded-lg border border-gray-300 px-2 py-0.5 text-sm disabled:opacity-60"
                  >
                    <option value="TTD">TTD</option>
                    <option value="USD">USD</option>
                  </select>
                </dd>
              </div>
              <Row label="Available to pay" value={pair(w.availableToPay)} strong />
              <Row label="Overdue" value={pair(w.overdue)} tone={any(w.overdue) ? 'red' : undefined} />
              <Row label="Advance to recover" value={pair(w.advance)} tone={any(w.advance) ? 'amber' : undefined} />
              {w.amountMissing > 0 && <Row label="Lines with amount missing" value={String(w.amountMissing)} tone="red" />}
              {any(w.inPreparedPayouts) && <Row label="In prepared payouts" value={pair(w.inPreparedPayouts)} />}
              <Row label="Paid to date" value={pair(w.paidToDate)} />
              <Row label="Commission" value={commissionText(w.commission)} />
              {(['TTD', 'USD'] as Currency[]).map((c) => (
                <Row
                  key={c}
                  label={`${c} bank details`}
                  value={w.bank[c].last4 ? `${w.bank[c].bankName ? `${w.bank[c].bankName} ` : ''}****${w.bank[c].last4}` : `Missing: ${w.bank[c].missing}`}
                  tone={!w.bank[c].last4 && c === w.payoutCurrency ? 'red' : undefined}
                />
              ))}
              <Row label="Payout schedule" value={SCHEDULE_LABEL[w.schedule] ?? w.schedule} />
              <Row label="Minimum payout" value={formatTtd(w.minimumPayout)} />
              <div className="py-1">
                <dt className="text-gray-500">Next renewals expected</dt>
                {w.renewals.length === 0 ? (
                  <dd className="text-gray-400">—</dd>
                ) : (
                  <dd>
                    <ul className="mt-0.5 space-y-0.5 text-xs">
                      {w.renewals.map((r, i) => (
                        <li key={i} className="flex justify-between gap-2">
                          <span className="truncate">{formatDate(r.date)} · {r.className || 'Class'}</span>
                          <span className="tabular-nums">{formatTtd(r.tutorGetsTtd)}</span>
                        </li>
                      ))}
                    </ul>
                  </dd>
                )}
              </div>
            </dl>

            <footer className="flex flex-wrap gap-2 border-t border-gray-100 px-4 py-3">
              <button type="button" disabled={w.onHold || w.payableLineIds.length === 0} onClick={() => setPayAll(w)} className={btnPrimary}>
                Pay all owed
              </button>
              <button type="button" disabled={w.onHold || !any(w.owedOpen)} onClick={() => setAmountForm({ kind: 'part', w })} className={btnSecondary}>
                Pay part
              </button>
              <button type="button" disabled={w.onHold} onClick={() => setAmountForm({ kind: 'one_off', w })} className={btnSecondary}>
                One-off payout
              </button>
              <button type="button" onClick={() => setSettingsFor(w)} className={btnSecondary}>Settings</button>
              {w.onHold ? (
                <button type="button" onClick={() => setReleaseFor(w)} className={btnSecondary}>Release hold</button>
              ) : (
                <button type="button" onClick={() => setHoldFor(w)} className={`${btnSecondary} text-amber-800`}>Hold</button>
              )}
            </footer>
          </article>
        ))}
      </div>

      {payAll && (
        <ConfirmDialog
          title={`Pay all owed to ${payAll.name}`}
          confirmLabel="Prepare payout"
          onClose={() => setPayAll(null)}
          message={
            <div className="space-y-2">
              <p>
                Prepare a payout for everything open ({pair(payAll.owedOpen)}
                {any(payAll.advance) ? `, less any advance (${pair(payAll.advance)})` : ''}), including lines not yet due. TTD and USD are paid as separate
                payouts. You then pay at the bank and mark it sent.
              </p>
              {payAll.availableToPay[payAll.payoutCurrency] < payAll.minimumPayout && (
                <p className="rounded bg-amber-50 px-2 py-1 text-amber-900">This is below their minimum payout of {formatTtd(payAll.minimumPayout)}.</p>
              )}
              {!payAll.bank[payAll.payoutCurrency].last4 && (
                <p className="rounded bg-red-50 px-2 py-1 text-red-700">
                  No {payAll.payoutCurrency} bank details: {payAll.bank[payAll.payoutCurrency].missing}. It will be refused.
                </p>
              )}
            </div>
          }
          onConfirm={async () => {
            const r = await financeFetch<any>('/api/admin/finance/payouts/pay-lines', { method: 'POST', body: JSON.stringify({ lineIds: payAll.payableLineIds }) });
            setPayAll(null);
            setNotice(`Prepared ${describeBatches(r.batches)} for ${payAll.name}. Pay it at the bank, then mark it sent.`);
            await load();
          }}
        />
      )}

      {amountForm && (
        <AmountPayoutModal
          kind={amountForm.kind}
          initialTutor={{ id: amountForm.w.tutorId, name: amountForm.w.name, email: amountForm.w.email }}
          today={data?.today ?? todayTt()}
          onClose={() => setAmountForm(null)}
          onDone={async (msg) => {
            setAmountForm(null);
            setNotice(msg);
            await load();
          }}
        />
      )}

      {settingsFor && (
        <SettingsModal
          w={settingsFor}
          onClose={() => setSettingsFor(null)}
          onSaved={async () => {
            setSettingsFor(null);
            setNotice(`Saved payout settings for ${settingsFor.name}.`);
            await load();
          }}
        />
      )}

      {holdFor && (
        <HoldModal
          w={holdFor}
          onClose={() => setHoldFor(null)}
          onSaved={async () => {
            setHoldFor(null);
            setNotice(`${holdFor.name} is on hold. They keep earning, but cannot be paid until released.`);
            await load();
          }}
        />
      )}

      {currencyFor && (
        <ConfirmDialog
          title="Change payout currency"
          confirmLabel={`Pay in ${currencyFor.to}`}
          onClose={() => setCurrencyFor(null)}
          message={
            <div className="space-y-2">
              <p>
                Pay <strong>{currencyFor.w.name}</strong> in <strong>{currencyFor.to}</strong> from now on? Their open lines move to {currencyFor.to}, using the{' '}
                {currencyFor.to === 'USD' ? 'USD amount Stripe recorded for each payment' : 'TTD amount of each payment'}. Lines without one show as
                “amount missing” in Exceptions. This is logged.
              </p>
              {!currencyFor.w.bank[currencyFor.to].last4 && (
                <p className="rounded bg-amber-50 px-2 py-1 text-amber-900">
                  They have no {currencyFor.to} bank details yet ({currencyFor.w.bank[currencyFor.to].missing}). Payouts will be refused until they do.
                </p>
              )}
            </div>
          }
          onConfirm={async () => {
            const r = await financeFetch<{ linesMoved: number }>(`/api/admin/finance/wallets/${currencyFor.w.tutorId}/currency`, {
              method: 'POST',
              body: JSON.stringify({ currency: currencyFor.to }),
            });
            setCurrencyFor(null);
            setNotice(`${currencyFor.w.name} is now paid in ${currencyFor.to}. ${r.linesMoved} open line(s) moved.`);
            await load();
          }}
        />
      )}

      {releaseFor && (
        <ConfirmDialog
          title="Release hold"
          confirmLabel="Release hold"
          onClose={() => setReleaseFor(null)}
          message={<p>Release the hold on <strong>{releaseFor.name}</strong>? They can be paid again straight away.</p>}
          onConfirm={async () => {
            await financeFetch(`/api/admin/finance/wallets/${releaseFor.tutorId}/hold`, { method: 'POST', body: JSON.stringify({ on: false }) });
            setReleaseFor(null);
            setNotice(`Released the hold on ${releaseFor.name}.`);
            await load();
          }}
        />
      )}
    </div>
  );
}

function SettingsModal({ w, onClose, onSaved }: { w: Wallet; onClose: () => void; onSaved: () => void }) {
  const [schedule, setSchedule] = useState<PayoutSchedule>(w.schedule);
  const [minimum, setMinimum] = useState(String(w.minimumPayout || ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Payout settings: ${w.name}`} onClose={onClose} busy={busy}>
      <div className="space-y-4">
        <fieldset>
          <legend className="text-sm font-medium text-gray-700">Payout schedule</legend>
          <div className="mt-1 space-y-1">
            {(Object.keys(SCHEDULE_LABEL) as PayoutSchedule[]).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="radio" name="schedule" checked={schedule === k} onChange={() => setSchedule(k)} />
                {SCHEDULE_LABEL[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Minimum payout (TT$)</span>
          <input type="number" min={0} step="0.01" value={minimum} onChange={(e) => setMinimum(e.target.value)} placeholder="0.00" className={inputCls} />
        </label>
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>Cancel</button>
          <button
            type="button"
            disabled={busy}
            className={btnPrimary}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await financeFetch(`/api/admin/finance/wallets/${w.tutorId}/settings`, {
                  method: 'POST',
                  body: JSON.stringify({ schedule, minimumPayout: Number(minimum || 0) }),
                });
                onSaved();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function HoldModal({ w, onClose, onSaved }: { w: Wallet; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Put ${w.name} on hold`} subtitle="They keep earning, but nothing can be paid to them until you release the hold." onClose={onClose} busy={busy}>
      <div className="space-y-4">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Reason (required)</span>
          <input type="text" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Bank details being checked" />
        </label>
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>Cancel</button>
          <button
            type="button"
            disabled={busy || reason.trim().length < 3}
            className={btnPrimary}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await financeFetch(`/api/admin/finance/wallets/${w.tutorId}/hold`, { method: 'POST', body: JSON.stringify({ on: true, reason }) });
                onSaved();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {busy ? 'Saving…' : 'Put on hold'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
