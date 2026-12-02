'use client';

// Message reports (Trust & Safety). Reports filed from Messages (migration
// 304): reason, the reporter's note and the message text as it was when
// reported. "Show conversation" loads the messages around it and is written to
// the admin audit log. Suspending an account stays on /admin/accounts/[id].

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase/client';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import { isEmailManagementOnlyAdmin } from '@/lib/auth/adminAccess';
import { REPORT_REASONS } from '@/lib/messaging/safety';

type Person = { id: string; name: string; role: string | null; totalReports?: number };
type Report = {
  id: string;
  reason: string;
  details: string | null;
  excerpt: string | null;
  sentAt: string | null;
  alsoBlocked: boolean;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  conversationId: string | null;
  messageId: string | null;
  reporter: Person;
  reported: Person | null;
};
type ContextMsg = {
  id: string;
  senderName: string;
  senderRole: string | null;
  content: string;
  attachment: string | null;
  createdAt: string;
  reported: boolean;
};

const reasonLabel = (id: string) => REPORT_REASONS.find((r) => r.id === id)?.label ?? id;
const when = (iso: string) => new Date(iso).toLocaleString('en-TT', { dateStyle: 'medium', timeStyle: 'short' });

export default function AdminMessageReportsPage() {
  const router = useRouter();
  const [authLoading, setAuthLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('open');
  const [reports, setReports] = useState<Report[]>([]);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [context, setContext] = useState<Record<string, ContextMsg[] | 'loading'>>({});

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      const { data: profile } = await supabase.from('profiles').select('role, email').eq('id', user.id).single();
      if (profile?.role !== 'admin') { router.push('/login'); return; }
      if (isEmailManagementOnlyAdmin(profile.email)) { router.replace('/admin/emails'); return; }
      setAuthLoading(false);
    })();
  }, [router]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/message-reports?status=${status}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load reports');
      setReports(json.reports ?? []);
      setAvailable(json.available !== false);
    } catch (e: any) {
      setError(e.message ?? 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { if (!authLoading) load(); }, [authLoading, load]);

  async function showConversation(r: Report) {
    if (context[r.id]) {
      setContext((c) => { const n = { ...c }; delete n[r.id]; return n; });
      return;
    }
    setContext((c) => ({ ...c, [r.id]: 'loading' }));
    try {
      const res = await fetch(`/api/admin/message-reports/${r.id}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load the conversation');
      setContext((c) => ({ ...c, [r.id]: json.messages ?? [] }));
    } catch (e: any) {
      setError(e.message ?? 'Could not load the conversation');
      setContext((c) => { const n = { ...c }; delete n[r.id]; return n; });
    }
  }

  async function setReportStatus(r: Report, next: string) {
    const note = next === 'open' ? null : window.prompt('Note for the record (optional)', r.reviewNote ?? '') ;
    if (note === null && next !== 'open') return;
    setBusy(r.id);
    setError('');
    try {
      const res = await fetch(`/api/admin/message-reports/${r.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Update failed');
      setReports((prev) => prev.filter((x) => x.id !== r.id || status === 'all'));
      if (status === 'all') void load();
    } catch (e: any) {
      setError(e.message ?? 'Update failed');
    } finally {
      setBusy(null);
    }
  }

  if (authLoading) {
    return (
      <DashboardLayout role="admin" userName="Admin">
        <div className="flex items-center justify-center py-20 text-gray-400">Loading…</div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="max-w-6xl mx-auto">
        <AdminBreadcrumb items={[{ label: 'Trust & Safety' }, { label: 'Message Reports' }]} />
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Message Reports</h1>
            <p className="text-gray-600 mt-2">
              Reports from Messages. The reported person is never told who reported them. Opening a conversation is
              recorded in the admin audit log. To suspend someone, open their account.
            </p>
          </div>
          <button onClick={load} className="shrink-0 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">Refresh</button>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {['open', 'reviewed', 'actioned', 'dismissed', 'all'].map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${status === s ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}
            >
              {s}
            </button>
          ))}
        </div>

        {!available && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Migration 304 (message_blocks, message_reports) is not applied on this database yet.
          </div>
        )}
        {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        {loading ? (
          <div className="py-16 text-center text-gray-400">Loading reports…</div>
        ) : reports.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white py-16 text-center text-gray-500">No {status === 'all' ? '' : status} reports.</div>
        ) : (
          <ul className="flex flex-col gap-3">
            {reports.map((r) => {
              const ctx = context[r.id];
              return (
                <li key={r.id} className="rounded-2xl border border-gray-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">{reasonLabel(r.reason)}</span>
                        <span className="text-xs text-gray-500">{r.messageId ? 'Message' : 'Conversation'} · {when(r.createdAt)}</span>
                        {r.alsoBlocked && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">Reporter also blocked</span>}
                        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold capitalize text-gray-700">{r.status}</span>
                      </div>
                      <p className="mt-2 text-sm text-gray-700">
                        <Link href={`/admin/accounts/${r.reporter.id}`} className="font-semibold hover:underline">{r.reporter.name}</Link>
                        <span className="text-gray-400"> ({r.reporter.role ?? '—'}) reported </span>
                        {r.reported ? (
                          <>
                            <Link href={`/admin/accounts/${r.reported.id}`} className="font-semibold text-red-700 hover:underline">{r.reported.name}</Link>
                            <span className="text-gray-400"> ({r.reported.role ?? '—'})</span>
                            {(r.reported.totalReports ?? 1) > 1 && (
                              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">{r.reported.totalReports} reports in total</span>
                            )}
                          </>
                        ) : (
                          <span className="text-gray-400">a deleted account</span>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {r.status !== 'open' ? (
                        <button disabled={busy === r.id} onClick={() => setReportStatus(r, 'open')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">Reopen</button>
                      ) : (
                        <>
                          <button disabled={busy === r.id} onClick={() => setReportStatus(r, 'actioned')} className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Action taken</button>
                          <button disabled={busy === r.id} onClick={() => setReportStatus(r, 'reviewed')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">Reviewed, no action</button>
                          <button disabled={busy === r.id} onClick={() => setReportStatus(r, 'dismissed')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-50 disabled:opacity-50">Dismiss</button>
                        </>
                      )}
                    </div>
                  </div>

                  {r.excerpt && (
                    <blockquote className="mt-3 rounded-lg border-l-4 border-red-300 bg-gray-50 px-3 py-2 text-sm text-gray-800 whitespace-pre-wrap">
                      {r.excerpt}
                      {r.sentAt && <div className="mt-1 text-xs text-gray-400">Sent {when(r.sentAt)}</div>}
                    </blockquote>
                  )}
                  {r.details && <p className="mt-2 text-sm text-gray-600"><span className="font-semibold">Reporter’s note:</span> {r.details}</p>}
                  {r.reviewNote && <p className="mt-2 text-sm text-gray-500"><span className="font-semibold">Review note:</span> {r.reviewNote}</p>}

                  {r.conversationId && (
                    <button onClick={() => showConversation(r)} className="mt-3 text-sm font-semibold text-itutor-green hover:underline">
                      {ctx ? 'Hide conversation' : 'Show conversation (audited)'}
                    </button>
                  )}
                  {ctx === 'loading' && <p className="mt-2 text-sm text-gray-400">Loading…</p>}
                  {Array.isArray(ctx) && (
                    <ol className="mt-2 flex flex-col gap-1 rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm">
                      {ctx.length === 0 && <li className="text-gray-400">No messages.</li>}
                      {ctx.map((m) => (
                        <li key={m.id} className={m.reported ? 'rounded bg-red-50 px-2 py-1' : 'px-2 py-1'}>
                          <span className="font-semibold text-gray-900">{m.senderName}</span>
                          <span className="text-xs text-gray-400"> {m.senderRole ?? ''} · {when(m.createdAt)}</span>
                          <div className="whitespace-pre-wrap text-gray-700">
                            {m.content}
                            {m.attachment && <span className="ml-1 text-xs text-gray-500">[{m.attachment}]</span>}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </DashboardLayout>
  );
}
