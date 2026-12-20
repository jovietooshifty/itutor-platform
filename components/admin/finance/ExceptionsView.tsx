'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/finance/money';
import { financeFetch } from './financeFetch';
import { ErrorBox, Modal, NoticeBox, btnPrimary, btnSecondary, inputCls } from './Modal';
import TutorPicker, { type PickedTutor } from './TutorPicker';

type Item = {
  kind: string;
  label: string;
  refId: string;
  title: string;
  detail: string;
  date: string | null;
  href: string;
  fix: 'line' | 'dismiss' | null;
};

export default function ExceptionsView() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [fixing, setFixing] = useState<Item | null>(null);
  const [closing, setClosing] = useState<Item | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await financeFetch<{ items: Item[] }>('/api/admin/finance/exceptions');
      setItems(r.items);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const kinds = Array.from(new Map((items ?? []).map((i) => [i.kind, i.label])).entries());
  const shown = (items ?? []).filter((i) => !kind || i.kind === kind);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-fin-navy">Exceptions</h2>
        <p className="text-sm text-gray-500">Everything in finance that needs a person. Each row says what is wrong and where to fix it.</p>
      </div>
      <NoticeBox onClose={() => setNotice(null)}>{notice}</NoticeBox>
      <ErrorBox>{error}</ErrorBox>

      <div className="flex flex-wrap gap-2" role="tablist">
        <button type="button" onClick={() => setKind('')} className={`rounded-full px-3 py-1.5 text-sm font-medium ${!kind ? 'bg-fin-navy text-white' : 'bg-white ring-1 ring-gray-200'}`}>
          All {items ? `(${items.length})` : ''}
        </button>
        {kinds.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full px-3 py-1.5 text-sm font-medium ${kind === k ? 'bg-fin-navy text-white' : 'bg-white ring-1 ring-gray-200'}`}>
            {label} ({(items ?? []).filter((i) => i.kind === k).length})
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-3">What</th>
              <th className="px-3 py-3">Who / which</th>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!items && <tr><td colSpan={4} className="px-4 py-10 text-center text-gray-400">Loading…</td></tr>}
            {items && shown.length === 0 && <tr><td colSpan={4} className="px-4 py-10 text-center text-gray-400">Nothing needs a person.</td></tr>}
            {shown.map((i) => (
              <tr key={`${i.kind}-${i.refId}`} className="bg-amber-50/40">
                <td className="px-3 py-2 font-medium text-gray-900">{i.label}</td>
                <td className="px-3 py-2">
                  <div>{i.title}</div>
                  <div className="text-xs text-gray-600">{i.detail}</div>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(i.date)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  <div className="flex justify-end gap-3">
                    {i.fix === 'line' && (
                      <button type="button" onClick={() => setFixing(i)} className="font-semibold text-fin-navy underline underline-offset-2">Fix</button>
                    )}
                    <Link href={i.href} className="text-fin-navy underline underline-offset-2">Open</Link>
                    {i.fix === 'dismiss' && (
                      <button type="button" onClick={() => setClosing(i)} className="text-gray-600 underline underline-offset-2">Close</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {fixing && (
        <FixLineModal
          item={fixing}
          onClose={() => setFixing(null)}
          onDone={async (msg) => {
            setFixing(null);
            setNotice(msg);
            await load();
          }}
        />
      )}
      {closing && (
        <CloseModal
          item={closing}
          onClose={() => setClosing(null)}
          onDone={async () => {
            setClosing(null);
            setNotice('Closed.');
            await load();
          }}
        />
      )}
    </div>
  );
}

function FixLineModal({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: (msg: string) => void }) {
  const defaultAction =
    item.kind === 'line_no_tutor' ? 'set_tutor' : item.kind === 'amount_missing' ? 'set_amount' : 'set_class_price';
  const [action, setAction] = useState(defaultAction);
  const [tutor, setTutor] = useState<PickedTutor | null>(null);
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body =
        action === 'set_tutor'
          ? { action, tutorId: tutor?.id }
          : action === 'set_class_price'
            ? { action, classPriceTtd: Number(value) }
            : action === 'set_amount'
              ? { action, amount: Number(value) }
              : { action, reason };
      await financeFetch(`/api/admin/finance/lines/${item.refId}/fix`, { method: 'POST', body: JSON.stringify(body) });
      onDone(action === 'write_off' ? 'Line written off. Nothing will be paid for it.' : 'Line fixed.');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Fix payment line" subtitle={item.title} onClose={onClose} busy={busy}>
      <div className="space-y-3 text-sm">
        <p className="text-gray-600">{item.detail}</p>
        <fieldset className="space-y-1">
          {[
            ['set_tutor', 'Set the tutor'],
            ['set_class_price', 'Set the class price (TT$); the tutor’s pay is worked out from it'],
            ['set_amount', 'Enter the amount owed to the tutor in their currency (the real amount, e.g. what arrived in USD)'],
            ['write_off', 'Write it off without a refund (nothing will be paid for it)'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-start gap-2">
              <input type="radio" checked={action === k} onChange={() => setAction(k)} className="mt-0.5" />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        {action === 'set_tutor' &&
          (tutor ? (
            <div className="flex justify-between rounded-lg bg-gray-50 px-3 py-2"><span>{tutor.name}</span><button type="button" onClick={() => setTutor(null)} className="text-xs underline">Change</button></div>
          ) : (
            <TutorPicker onPick={setTutor} className="relative w-full" />
          ))}
        {(action === 'set_class_price' || action === 'set_amount') && (
          <input type="number" min={0} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} className={inputCls} placeholder="0.00" />
        )}
        {action === 'write_off' && (
          <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="Why (at least 10 characters)" />
        )}
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} className={btnPrimary}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  );
}

function CloseModal({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Close: ${item.label}`} subtitle={item.title} onClose={onClose} busy={busy}>
      <div className="space-y-3 text-sm">
        <p className="text-gray-600">Close this without changing any money. Say why; it is logged.</p>
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="e.g. Interest payment, not a student" />
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>Back</button>
          <button
            type="button"
            disabled={busy || note.trim().length < 3}
            className={btnPrimary}
            onClick={async () => {
              setBusy(true);
              try {
                await financeFetch('/api/admin/finance/exceptions', { method: 'POST', body: JSON.stringify({ kind: item.kind, refId: item.refId, note }) });
                onDone();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            Close it
          </button>
        </div>
      </div>
    </Modal>
  );
}
