'use client';

// "Report" on a class stream post or reply, with the option to block its author.

import { useState } from 'react';
import { REPORT_REASONS, type ReportReason } from '@/lib/messaging/safety';

/** Shown by a list in place of the posts it has just removed. */
export function BlockedNotice({ className = 'rounded-lg border border-gray-200 bg-white p-3 text-[13px] text-gray-700' }: { className?: string }) {
  return (
    <p role="status" className={`m-0 ${className}`}>
      Reported and blocked. Their posts are hidden, and our team will review the report within 24 hours.
    </p>
  );
}

export default function ReportPost({
  postId,
  replyId,
  onBlocked,
}: {
  postId: string;
  replyId?: string;
  /** The author is now blocked: take their posts off the screen. */
  onBlocked?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('inappropriate');
  const [details, setDetails] = useState('');
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<null | { blocked: boolean }>(null);

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/stream/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, replyId, reason, details, block }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? 'The report did not send. Try again.');
      setDone({ blocked: data.blocked === true });
      setOpen(false);
      if (data.blocked === true) onBlocked?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The report did not send. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p className="m-0 text-[12px] text-gray-500" role="status">
        Reported. Our team will review it within 24 hours.{done.blocked ? ' Refresh to hide their posts.' : ''}
      </p>
    );
  }

  return (
    <div className="text-[12px]">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="min-h-[32px] text-gray-500 underline">
        Report
      </button>
      {open ? (
        <div className="mt-1 flex max-w-sm flex-col gap-2 rounded-lg border border-gray-200 bg-white p-3 text-gray-800">
          <label className="flex flex-col gap-1">
            Reason
            <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)} className="rounded border border-gray-300 p-2 text-[14px]">
              {REPORT_REASONS.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Details (optional)
            <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={2} className="rounded border border-gray-300 p-2 text-[14px]" />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
            Also block this person
          </label>
          {error ? <p role="alert" className="m-0 text-red-600">{error}</p> : null}
          <button type="button" onClick={send} disabled={busy} className="rounded bg-gray-900 px-3 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
