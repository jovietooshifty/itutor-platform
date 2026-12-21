'use client';

/**
 * TutorClientsV2 — "Feedback" in the new tutor UI (the route stays
 * /tutor/clients; renamed from Clients, owner 13 Dec 2026): everyone the tutor
 * teaches, and the one place feedback happens. Same data and rules as the old page
 * (app/tutor/clients/page.tsx, GET /api/tutor/clients):
 * - one row per student, with attendance (always with its denominator), the
 *   linked parent when there is one, and a way to message either;
 * - feedback in one of three states: asked for (filled button + who asked),
 *   already given this month (a stamp, nothing to press) or neither (an outline
 *   button). An open request outranks the monthly lock.
 *
 * What changed: the new shell, the design-system pieces, and no paragraphs.
 * The old header explained the quota, the parent link and the sort order; the
 * rows now show each of those as a state instead.
 *
 * THE FEEDBACK LOOP
 *   student / parent asks  → POST /api/feedback/requests
 *   → tutor gets a notification AND a "needs your attention" row on Home
 *   → both open /tutor/clients?feedback=<childId>, which opens the sheet here
 *   → FeedbackSheetV2 → POST /api/feedback
 * The tutor can switch feedback off in Settings (profiles.accepts_feedback_
 * requests). Off: requests are refused upstream and the feedback actions are
 * hidden here, with one line saying so.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChatCircle, Check, X } from '@phosphor-icons/react';
import { Button, Card, Segmented } from '@/components/ui';
import { useProfile } from '@/lib/hooks/useProfile';
import { getOrCreateConversation } from '@/lib/services/notificationService';
import { cn } from '@/lib/utils';
import FeedbackSheetV2 from './FeedbackSheetV2';

type Attendance = {
  label: string;
  rate: number | null;
  counted: number;
  attended: number;
  late: number;
  absent: number;
  cancelled: number;
  excluded: number;
};

type Client = {
  id: string;
  name: string;
  avatar: string | null;
  formLevel: string | null;
  classes: Array<{ id: string; name: string }>;
  joinedAt: string | null;
  parent: { id: string; name: string; avatar: string | null } | null;
  attendance: Attendance | null;
  openRequest: { id: string; requestedAt: string; by: string } | null;
  feedbackThisMonth: { id: string; at: string } | null;
};

type Filter = 'all' | 'requests' | 'given' | 'not-given';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

function Avatar({ url, name, size, badge }: { url: string | null; name: string; size: number; badge?: boolean }) {
  const face = url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className="block shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-surface-sunken font-display font-extrabold text-ink"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {initialsOf(name)}
    </span>
  );
  if (!badge) return face;
  // Role badge, from the design: a 17px student-green dot at the bottom right,
  // ringed in the card's colour so it reads as sitting on top of the photo.
  return (
    <span className="relative block shrink-0" style={{ width: size, height: size }}>
      {face}
      <span
        aria-hidden
        className="absolute block rounded-full bg-brand"
        style={{ width: 17, height: 17, right: -3, bottom: -3, boxShadow: '0 0 0 2.5px #ffffff' }}
      />
    </span>
  );
}

/** A real, bordered 44px button — the parent's one did not read as a button (owner, 13 Dec). */
function MessageButton({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={label}
      className="ds-press flex size-11 shrink-0 items-center justify-center rounded-ds-btn bw-hair border-ink bg-surface-card text-ink cursor-pointer disabled:opacity-60 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-surface-sunken"
    >
      <ChatCircle size={20} weight="bold" aria-hidden />
    </button>
  );
}

export default function TutorClientsV2() {
  const router = useRouter();
  const params = useSearchParams();
  const { profile } = useProfile();

  const [classFilter, setClassFilter] = useState<string>(params?.get('classId') ?? 'all');
  const [query, setQuery] = useState(params?.get('q') ?? '');
  const [filter, setFilter] = useState<Filter>('all');
  const [clients, setClients] = useState<Client[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [composingFor, setComposingFor] = useState<Client | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [messaging, setMessaging] = useState<string | null>(null);
  // null = unknown (column missing or still loading): treated as "on".
  const [accepts, setAccepts] = useState<boolean | null>(null);

  const q = query.trim().toLowerCase();
  const classId = classFilter === 'all' ? null : classFilter;
  const feedbackOff = accepts === false;

  const flash = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(null), 6000);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/tutor/clients', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok) {
        setClients(json.students ?? []);
        setClasses(json.classes ?? []);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    fetch('/api/tutor/feedback-settings', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { accepts: null }))
      .then((j) => setAccepts(typeof j.accepts === 'boolean' ? j.accepts : null))
      .catch(() => undefined);
  }, [load]);

  // The notification and the Home row both arrive as ?feedback=<childId>: open
  // that student's sheet once, as soon as the roll has loaded.
  const deepLinked = useRef(false);
  useEffect(() => {
    const target = params?.get('feedback');
    if (!target || deepLinked.current || loading) return;
    deepLinked.current = true;
    const c = clients.find((x) => x.id === target);
    // Open the sheet when it can be written; otherwise SAY why. Opening nothing
    // left a tutor who tapped the notification on a plain list, which read as
    // "the feedback page is still the old one" (owner, 13 Dec 2026).
    if (!c) flash('That student is no longer on your list.');
    else if (feedbackOff) flash('Feedback is off. Turn it on in Settings to reply.');
    else if (c.feedbackThisMonth && !c.openRequest) flash(`You already sent ${c.name.split(' ')[0]} feedback on ${c.feedbackThisMonth.at}.`);
    else setComposingFor(c);
    // Drop the param so a refresh does not reopen it.
    const next = new URLSearchParams(params?.toString());
    next.delete('feedback');
    const qs = next.toString();
    router.replace(qs ? `/tutor/clients?${qs}` : '/tutor/clients', { scroll: false });
  }, [params, loading, clients, router, feedbackOff, flash]);

  // Keep the URL in step with the filters so a filtered view can be linked.
  useEffect(() => {
    if (deepLinked.current === false && params?.get('feedback')) return;
    const next = new URLSearchParams();
    if (classId) next.set('classId', classId);
    if (query.trim()) next.set('q', query.trim());
    const qs = next.toString();
    router.replace(qs ? `/tutor/clients?${qs}` : '/tutor/clients', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, query, router]);

  const scoped = useMemo(() => {
    let list = classId ? clients.filter((c) => c.classes.some((k) => k.id === classId)) : clients;
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.parent?.name ?? '').toLowerCase().includes(q) ||
          c.classes.some((k) => k.name.toLowerCase().includes(q))
      );
    }
    return list;
  }, [clients, classId, q]);

  const counts = useMemo(
    () => ({
      all: scoped.length,
      requests: scoped.filter((c) => c.openRequest).length,
      given: scoped.filter((c) => c.feedbackThisMonth).length,
      'not-given': scoped.filter((c) => !c.feedbackThisMonth).length,
    }),
    [scoped]
  );

  const shown = useMemo(() => {
    if (filter === 'requests') return scoped.filter((c) => c.openRequest);
    if (filter === 'given') return scoped.filter((c) => c.feedbackThisMonth);
    if (filter === 'not-given') return scoped.filter((c) => !c.feedbackThisMonth);
    return scoped;
  }, [scoped, filter]);

  const className = classId ? classes.find((c) => c.id === classId)?.name ?? null : null;

  const message = async (otherId: string) => {
    if (!profile?.id || messaging) return;
    setMessaging(otherId);
    try {
      const conversationId = await getOrCreateConversation(profile.id, otherId);
      router.push(`/tutor/messages/${conversationId}`);
    } catch {
      flash('Could not open that conversation.');
    } finally {
      setMessaging(null);
    }
  };

  if (loading) {
    return (
      <div aria-busy className="flex flex-col gap-ds-3">
        <div className="h-9 w-40 animate-pulse rounded-ds-sm bg-surface-sunken" />
        <div className="h-11 animate-pulse rounded-ds-btn bg-surface-sunken" />
        <div className="h-36 animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-36 animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  }

  const FILTERS: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    ...(feedbackOff
      ? []
      : ([
          { id: 'requests', label: 'Asked' },
          { id: 'given', label: 'Given' },
          { id: 'not-given', label: 'Not yet' },
        ] as { id: Filter; label: string }[])),
  ];

  return (
    <div className="flex flex-col gap-ds-4">
      <div className="flex items-center justify-between gap-ds-3">
        <h1 className="ds-page-title m-0 min-w-0 truncate font-display font-extrabold text-ink">Feedback</h1>
        {className ? (
          <Link href="/tutor/clients" className="ds-press inline-flex min-h-[44px] items-center gap-[6px] text-[14px] font-extrabold text-ink no-underline">
            <span className="max-w-[160px] truncate">{className}</span>
            <X size={16} weight="bold" aria-label="Show everyone" />
          </Link>
        ) : null}
      </div>

      {feedbackOff ? (
        <Card tone="outlined" className="flex-row items-center gap-ds-3">
          <span className="min-w-0 flex-1 text-[14px] font-extrabold text-ink">Feedback is off</span>
          <Link href="/tutor/settings" className="ds-link shrink-0 text-[14px] font-extrabold text-ink">
            Turn on
          </Link>
        </Card>
      ) : null}

      {toast ? (
        <p role="status" className="m-0 rounded-ds-card bw-hair border-brand-edge bg-[#e6f7ec] p-ds-3 text-[14px] font-bold text-ink">
          {toast}
        </p>
      ) : null}

      <label className="relative block">
        <span className="sr-only">Search students or parents</span>
        <svg
          aria-hidden
          width="18"
          height="18"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute left-ds-3 top-1/2 -translate-y-1/2 fill-none stroke-ink-muted"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search students or parents"
          className="h-11 w-full rounded-ds-btn bw-hair border-border bg-surface-card pl-10 pr-ds-3 font-body text-[16px] text-ink outline-none focus:border-ink"
        />
      </label>

      {FILTERS.length > 1 ? (
        <Segmented<Filter>
          label="Filter by feedback"
          value={filter}
          onChange={setFilter}
          options={FILTERS.map((f) => ({
            id: f.id,
            label: (
              <span className="flex min-h-[28px] items-center gap-[5px] whitespace-nowrap text-[13px]">
                {f.label}
                <span className={cn('tabular-nums', f.id === filter ? 'text-brand' : 'text-ink-muted')}>{counts[f.id]}</span>
              </span>
            ),
          }))}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <div className="flex items-center gap-ds-3 text-[13px] font-bold text-ink-muted" aria-label="Colour key">
          <span className="inline-flex items-center gap-[6px]">
            <span aria-hidden className="block size-[12px] rounded-full bg-brand" />
            Student
          </span>
          <span className="inline-flex items-center gap-[6px]">
            <span aria-hidden className="block size-[12px] rounded-[3px] bg-[#12294b]" />
            Parent
          </span>
        </div>
        {classes.length > 1 ? (
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter by class"
            className="h-11 max-w-[60%] rounded-ds-btn bw-hair border-border bg-surface-card px-ds-3 font-body text-[16px] font-bold text-ink outline-none focus:border-ink sm:w-56"
          >
            <option value="all">All classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {loadFailed ? (
        <Card title="Students didn't load" body="Check your connection and try again.">
          <Button variant="outline" size="md" onClick={() => void load()}>
            Try again
          </Button>
        </Card>
      ) : clients.length === 0 ? (
        <Card title="No students yet" body="Students appear here once they join a class or book a lesson." />
      ) : scoped.length === 0 ? (
        <Card title="Nobody matches" className="items-start">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery('');
              setClassFilter('all');
              setFilter('all');
            }}
          >
            Clear filters
          </Button>
        </Card>
      ) : shown.length === 0 ? (
        <p className="m-0 py-ds-4 text-[14px] text-ink-muted">
          {filter === 'requests' ? 'Nobody has asked for feedback.' : filter === 'given' ? 'No feedback given this month.' : 'Everyone has had feedback this month.'}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-ds-3 p-0">
          {shown.map((c) => {
            const first = c.name.split(' ')[0];
            // In the selected class only, when one is selected.
            const classNames = (classId ? c.classes.filter((k) => k.id === classId) : c.classes).map((k) => k.name);
            const line1 = [c.formLevel, classNames.join(', ') || null].filter(Boolean).join(' · ');
            const attendance = c.attendance
              ? c.attendance.label === 'No sessions yet'
                ? 'no sessions yet'
                : c.attendance.label
              : 'no sessions yet';
            return (
              <li key={c.id}>
                <Card as="article" className="gap-ds-3">
                  <div className="flex items-start gap-ds-3">
                    <Avatar url={c.avatar} name={c.name} size={44} badge />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[16px] font-extrabold leading-5 text-ink">{c.name}</div>
                      {line1 ? <div className="truncate text-[13px] leading-[18px] text-ink-muted">{line1}</div> : null}
                      <div className="truncate text-[13px] leading-[18px] text-ink-muted">Attendance · {attendance}</div>
                    </div>
                    <MessageButton
                      label={`Message ${first}`}
                      busy={messaging === c.id}
                      onClick={() => void message(c.id)}
                    />
                  </div>

                  {c.parent ? (
                    <div className="flex items-center gap-ds-3 bw-t-hair border-line-soft pt-ds-3">
                      <span
                        aria-hidden
                        className="flex size-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[#12294b] font-display text-[13px] font-extrabold text-white"
                      >
                        {(c.parent.name.trim()[0] ?? 'P').toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-extrabold leading-5 text-ink">{c.parent.name}</span>
                        <span className="block text-[12px] leading-4 text-ink-muted">Parent</span>
                      </span>
                      <MessageButton
                        label={`Message ${c.parent.name}`}
                        busy={messaging === c.parent.id}
                        onClick={() => void message(c.parent!.id)}
                      />
                    </div>
                  ) : null}

                  {feedbackOff ? null : (
                    <div className="flex items-center gap-ds-3 bw-t-hair border-line-soft pt-ds-3">
                      {c.openRequest ? (
                        <>
                          <span className="min-w-0 flex-1 truncate text-[14px] font-extrabold text-ink">
                            {c.openRequest.by === 'parent' ? 'Parent' : 'Student'} asked
                            <span className="font-bold text-ink-muted"> · {c.openRequest.requestedAt}</span>
                          </span>
                          <Button variant="primary" size="sm" className="min-h-[44px]" onClick={() => setComposingFor(c)}>
                            Give feedback
                          </Button>
                        </>
                      ) : c.feedbackThisMonth ? (
                        <span className="flex min-h-[44px] min-w-0 flex-1 items-center gap-[6px] text-[14px] font-extrabold text-ink">
                          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand text-ink">
                            <Check size={12} weight="bold" />
                          </span>
                          Feedback sent
                          <span className="font-bold text-ink-muted"> · {c.feedbackThisMonth.at}</span>
                        </span>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate text-[14px] font-extrabold text-ink">
                            Not sent yet
                            <span className="font-bold text-ink-muted"> · This month</span>
                          </span>
                          <Button variant="outline" size="sm" className="min-h-[44px]" onClick={() => setComposingFor(c)}>
                            Give feedback
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {composingFor ? (
        <FeedbackSheetV2
          student={{
            id: composingFor.id,
            name: composingFor.name,
            parentName: composingFor.parent?.name ?? null,
            attendance: composingFor.attendance,
            openRequest: composingFor.openRequest,
          }}
          classId={classId}
          onClose={() => setComposingFor(null)}
          onSent={(m) => {
            setComposingFor(null);
            flash(m);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
