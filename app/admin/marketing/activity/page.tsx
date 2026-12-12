'use client';

/**
 * /admin/marketing/activity — which classes and tutors are active.
 *
 * Read-only by design (Marketing Admin Account Spec): no archive, restore, edit
 * or delete. The rules live in migration 308; this page filters and sorts.
 *
 * "Last session" and "Paid students" sit beside the status because a tutor
 * merely opening a class keeps it from auto-archiving, with no sessions or
 * students behind it.
 */

import { useEffect, useMemo, useState } from 'react';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import { Pill, Segmented, Stat, fmtDate } from '@/components/admin/demand/DemandUi';
import { ShowMoreFooter, useShowMore } from '@/components/admin/ShowMore';
import { useMarketingAdminGuard } from '@/lib/hooks/useMarketingAdminGuard';

type View = 'tutors' | 'classes';
type StatusFilter = 'all' | 'active' | 'inactive';

interface TutorRow {
  tutor_id: string;
  name: string | null;
  email: string | null;
  activity_status: 'active' | 'inactive';
  never_published: boolean;
  active_classes: number;
  inactive_classes: number;
  draft_classes: number;
  last_session_at: string | null;
  joined_at: string | null;
  is_dev_account: boolean;
}

interface ClassRow {
  group_id: string;
  name: string | null;
  subject: string | null;
  tutor_id: string;
  tutor_name: string | null;
  activity_status: 'active' | 'inactive' | 'draft';
  archive_reason: 'auto' | 'admin' | 'tutor' | null;
  archive_note: string | null;
  archived_at: string | null;
  created_at: string | null;
  paid_students: number;
  last_session_at: string | null;
  next_session_at: string | null;
}

type TutorSort = 'status' | 'name' | 'classes' | 'last_session';
type ClassSort = 'status' | 'name' | 'tutor' | 'paid' | 'last_session';

const REASON_LABEL: Record<string, string> = {
  auto: 'Auto-inactive (90 days)',
  admin: 'Archived by admin',
  tutor: 'Archived by tutor',
};

function byNullableDateDesc(a: string | null, b: string | null) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return b.localeCompare(a);
}

function text(a: string | null | undefined) {
  return (a ?? '').toLocaleLowerCase();
}

export default function MarketingActivityPage() {
  const { ready } = useMarketingAdminGuard();
  const [view, setView] = useState<View>('tutors');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [tutorSort, setTutorSort] = useState<TutorSort>('status');
  const [classSort, setClassSort] = useState<ClassSort>('status');
  const [hideDev, setHideDev] = useState(true);
  const [tutorFilter, setTutorFilter] = useState<string | null>(null);

  const [tutors, setTutors] = useState<TutorRow[] | null>(null);
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const [t, c] = await Promise.all(
          (['tutors', 'classes'] as const).map(async (v) => {
            const res = await fetch(`/api/admin/marketing/activity?view=${v}`, { cache: 'no-store' });
            const json = await res.json();
            if (!res.ok) throw new Error(json?.error ?? 'Could not load activity.');
            return json.rows;
          })
        );
        if (cancelled) return;
        setTutors(t as TutorRow[]);
        setClasses(c as ClassRow[]);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load activity.');
      }
    })();
    return () => { cancelled = true; };
  }, [ready]);

  const visibleTutors = useMemo(() => {
    if (!tutors) return [];
    const q = text(search.trim());
    const rows = tutors.filter((t) => {
      if (hideDev && t.is_dev_account) return false;
      if (status !== 'all' && t.activity_status !== status) return false;
      if (q && !text(t.name).includes(q) && !text(t.email).includes(q)) return false;
      return true;
    });
    return rows.sort((a, b) => {
      switch (tutorSort) {
        case 'name': return text(a.name).localeCompare(text(b.name));
        case 'classes': return b.active_classes - a.active_classes || b.inactive_classes - a.inactive_classes;
        case 'last_session': return byNullableDateDesc(a.last_session_at, b.last_session_at);
        default:
          if (a.activity_status !== b.activity_status) return a.activity_status === 'active' ? -1 : 1;
          return b.active_classes - a.active_classes || text(a.name).localeCompare(text(b.name));
      }
    });
  }, [tutors, search, status, tutorSort, hideDev]);

  const visibleClasses = useMemo(() => {
    if (!classes) return [];
    const q = text(search.trim());
    const rows = classes.filter((c) => {
      if (tutorFilter && c.tutor_id !== tutorFilter) return false;
      if (status !== 'all' && c.activity_status !== status) return false;
      if (q && !text(c.name).includes(q) && !text(c.subject).includes(q) && !text(c.tutor_name).includes(q)) return false;
      return true;
    });
    const order = { active: 0, draft: 1, inactive: 2 } as const;
    return rows.sort((a, b) => {
      switch (classSort) {
        case 'name': return text(a.name).localeCompare(text(b.name));
        case 'tutor': return text(a.tutor_name).localeCompare(text(b.tutor_name));
        case 'paid': return b.paid_students - a.paid_students;
        case 'last_session': return byNullableDateDesc(a.last_session_at, b.last_session_at);
        default:
          return order[a.activity_status] - order[b.activity_status] || text(a.name).localeCompare(text(b.name));
      }
    });
  }, [classes, search, status, classSort, tutorFilter]);

  const tutorMore = useShowMore(visibleTutors);
  const classMore = useShowMore(visibleClasses);

  const counts = useMemo(() => {
    const t = (tutors ?? []).filter((x) => !(hideDev && x.is_dev_account));
    const c = classes ?? [];
    return {
      activeTutors: t.filter((x) => x.activity_status === 'active').length,
      inactiveTutors: t.filter((x) => x.activity_status === 'inactive').length,
      neverPublished: t.filter((x) => x.never_published).length,
      activeClasses: c.filter((x) => x.activity_status === 'active').length,
      inactiveClasses: c.filter((x) => x.activity_status === 'inactive').length,
    };
  }, [tutors, classes, hideDev]);

  const tutorName = tutorFilter ? tutors?.find((t) => t.tutor_id === tutorFilter)?.name ?? 'this tutor' : null;

  if (!ready) {
    return (
      <DashboardLayout role="admin" userName="Admin">
        <div className="flex items-center justify-center py-20 text-gray-500">Loading…</div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
        <AdminBreadcrumb items={[{ label: 'Class & Tutor Activity' }]} />

        <header className="mt-4">
          <h1 className="text-3xl font-bold text-gray-900">Class &amp; tutor activity</h1>
          <p className="mt-1 max-w-2xl text-gray-600">
            A tutor is active with at least one published, unarchived class. Classes archive
            themselves after 90 days with no tutor visit and no sessions.
          </p>
        </header>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Stat label="Active tutors" value={counts.activeTutors} tone="green" />
          <Stat label="Inactive tutors" value={counts.inactiveTutors} hint={`${counts.neverPublished} never published`} />
          <Stat label="Active classes" value={counts.activeClasses} tone="green" />
          <Stat label="Inactive classes" value={counts.inactiveClasses} />
          <Stat label="All classes" value={(classes ?? []).length} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Segmented<View>
            value={view}
            onChange={(v) => { setView(v); if (v === 'tutors') setTutorFilter(null); }}
            options={[['tutors', 'Tutors'], ['classes', 'Classes']]}
          />
          <Segmented<StatusFilter>
            value={status}
            onChange={setStatus}
            options={[['all', 'All'], ['active', 'Active'], ['inactive', 'Inactive']]}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={view === 'tutors' ? 'Search name or email' : 'Search class, subject or tutor'}
            className="min-w-[14rem] flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            Sort
            {view === 'tutors' ? (
              <select value={tutorSort} onChange={(e) => setTutorSort(e.target.value as TutorSort)} className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm">
                <option value="status">Status</option>
                <option value="name">Name</option>
                <option value="classes">Class count</option>
                <option value="last_session">Last session</option>
              </select>
            ) : (
              <select value={classSort} onChange={(e) => setClassSort(e.target.value as ClassSort)} className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm">
                <option value="status">Status</option>
                <option value="name">Class</option>
                <option value="tutor">Tutor</option>
                <option value="paid">Paid students</option>
                <option value="last_session">Last session</option>
              </select>
            )}
          </label>
          {view === 'tutors' ? (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={hideDev} onChange={(e) => setHideDev(e.target.checked)} />
              Hide test accounts
            </label>
          ) : null}
        </div>

        {tutorFilter && view === 'classes' ? (
          <p className="mt-3 text-sm text-gray-700">
            Showing classes for <strong>{tutorName}</strong>.{' '}
            <button type="button" className="text-itutor-green underline" onClick={() => setTutorFilter(null)}>
              Show all tutors
            </button>
          </p>
        ) : null}

        <section className="mt-4 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          {error ? (
            <p className="p-5 text-sm text-red-600">{error}</p>
          ) : !tutors || !classes ? (
            <p className="p-5 text-sm text-gray-500">Loading…</p>
          ) : view === 'tutors' ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Tutor</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Active classes</th>
                    <th className="px-4 py-3 text-right">Inactive classes</th>
                    <th className="px-4 py-3">Last session</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {tutorMore.visible.map((t) => (
                    <tr key={t.tutor_id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 break-words">{t.name || 'Unnamed tutor'}</div>
                        <div className="text-xs text-gray-500 break-all">{t.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        {t.activity_status === 'active' ? (
                          <Pill tone="green">Active</Pill>
                        ) : t.never_published ? (
                          <Pill>Never published</Pill>
                        ) : (
                          <Pill tone="amber">Inactive</Pill>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {t.active_classes + t.inactive_classes > 0 ? (
                          <button
                            type="button"
                            className="text-itutor-green underline"
                            onClick={() => { setTutorFilter(t.tutor_id); setView('classes'); setStatus('all'); setSearch(''); }}
                          >
                            {t.active_classes}
                          </button>
                        ) : (
                          t.active_classes
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{t.inactive_classes}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{t.last_session_at ? fmtDate(t.last_session_at) : '—'}</td>
                    </tr>
                  ))}
                  {visibleTutors.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-500">No tutors match.</td></tr>
                  ) : null}
                </tbody>
              </table>
              <ShowMoreFooter {...tutorMore} noun="tutors" className="px-4 pb-3" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Class</th>
                    <th className="px-4 py-3">Tutor</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Paid students</th>
                    <th className="px-4 py-3">Last session</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {classMore.visible.map((c) => (
                    <tr key={c.group_id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 break-words">{c.name || 'Untitled class'}</div>
                        <div className="text-xs text-gray-500">{c.subject}</div>
                      </td>
                      <td className="px-4 py-3 break-words">{c.tutor_name || '—'}</td>
                      <td className="px-4 py-3">
                        {c.activity_status === 'active' ? (
                          <Pill tone="green">Active</Pill>
                        ) : c.activity_status === 'draft' ? (
                          <Pill>Draft</Pill>
                        ) : (
                          <div>
                            <Pill tone="amber">Inactive</Pill>
                            <div className="mt-1 text-xs text-gray-600">
                              {REASON_LABEL[c.archive_reason ?? 'tutor']}
                              {c.archived_at ? `, ${fmtDate(c.archived_at)}` : ''}
                            </div>
                            {c.archive_note ? (
                              <div className="mt-0.5 text-xs italic text-gray-500 break-words">“{c.archive_note}”</div>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{c.paid_students}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{c.last_session_at ? fmtDate(c.last_session_at) : '—'}</td>
                    </tr>
                  ))}
                  {visibleClasses.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-500">No classes match.</td></tr>
                  ) : null}
                </tbody>
              </table>
              <ShowMoreFooter {...classMore} noun="classes" className="px-4 pb-3" />
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
