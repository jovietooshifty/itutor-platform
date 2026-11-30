'use client';

/**
 * TutorClassManageV2 — the new "Manage class" screen (canvas m10 phone,
 * d03 desktop). The default view of /tutor/classes/[id] under the new UI.
 *
 * What it shows is all real: derived state, next session, seats, enrolment
 * (open / closed for a break / full), the roster with payment and access
 * read from `group_enrollments.status`, pending join requests, and a share
 * card with the class's real link.
 *
 * Everything that changes the class still happens in the full class hub
 * (the old page, now inside the new shell), reached with `?tab=`:
 * Edit class → settings, Add a session → sessions, requests and adding a known
 * student → roster, Pause → settings (the pause control lives in its Danger
 * zone). "Class tools" lists all four so nothing the hub does is lost.
 *
 * Left out, because nothing backs them:
 * - "Confirm class is still on" (no confirmation record exists);
 * - "Class views" (no view tracking);
 * - m13's invitation list with statuses (the only invite API adds a student
 *   to the class directly, which m13 promises never to do). "Add students"
 *   opens the share sheet instead.
 *
 * Share links use NEXT_PUBLIC_APP_URL (the live site in production, the
 * preview on previews), never the canvas's illustrative itutor.app/c/… link.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, Card, NavRow, SubjectTile, Tag } from '@/components/ui';
import { Sheet } from '@/components/parent/v2/Sheet';
import { subjectCode, subjectColor } from '@/components/parent/v2/subjectTile';
import { AST_TIME_ZONE } from '@/lib/utils/scheduleFormat';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { parentInitials } from '@/components/parent/v2/initials';
import { STATE_TAG, money, shortDate, type ClassItem } from './classState';
import { shareOrCopy } from '@/components/tutor/classHub/shared';
import { GoogleLogo, WhatsappLogo } from '@phosphor-icons/react';
import ClassPausePanel from '@/components/tutor/ClassPausePanel';
import { classTypeLine } from '@/lib/classes/classTypeLine';

type RosterRow = {
  id: string;
  name: string;
  parent: string | null;
  enrolledAt: string | null;
  status: string;
  graceEndsAt: string | null;
  seatType: string | null;
};

type Overview = {
  class: ClassItem & {
    format: 'online' | 'physical' | 'hybrid' | null;
    endDate: string | null;
    enrolmentClosedUntil: string | null;
    requireJoinRequests: boolean;
    whatsappLink?: string | null;
    classroomLink?: string | null;
  };
  next: { id: string; start: string; end: string } | null;
  lastEnded: string | null;
  lastId: string | null;
  roster: RosterRow[];
  requests: Array<{ id: string; name: string; at: string | null }>;
};

type Tone = 'brand' | 'warning' | 'danger' | 'outline' | 'dark';

/** Payment and access, from the enrolment's billing status. */
function enrolmentLabels(status: string, free: boolean): { line: string; payment: string; access: string; tag: string; tone: Tone } {
  switch (status) {
    case 'ACTIVE':
      return free
        ? { line: 'Enrolled · free class', payment: 'Free', access: 'Active', tag: 'Enrolled', tone: 'brand' }
        : { line: 'Enrolled · paid', payment: 'Paid', access: 'Active', tag: 'Paid', tone: 'brand' };
    case 'SECURED':
      return { line: 'Spot secured · starts soon', payment: 'Secured', access: 'Starts soon', tag: 'Secured', tone: 'outline' };
    case 'PENDING_PAYMENT':
      return { line: 'Checkout started · payment pending', payment: 'Pending', access: 'Not yet', tag: 'Waiting', tone: 'outline' };
    case 'GRACE':
      return { line: 'Payment failed · in grace period', payment: 'Failed', access: 'Grace period', tag: 'Action', tone: 'danger' };
    case 'SUSPENDED':
    case 'ACTIVATION_FAILED':
      return { line: 'Payment failed · access on hold', payment: 'Failed', access: 'On hold', tag: 'Action', tone: 'danger' };
    case 'COMPLETED':
      return { line: 'Completed', payment: 'Paid', access: 'Ended', tag: 'Done', tone: 'outline' };
    default:
      return { line: status.toLowerCase().replace(/_/g, ' '), payment: '—', access: '—', tag: status, tone: 'outline' };
  }
}

const PAY_TONE: Record<string, Tone> = { Paid: 'brand', Free: 'brand', Failed: 'danger', Pending: 'warning', Secured: 'outline' };

function timeRange(start: string, end: string): string {
  const t = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: AST_TIME_ZONE });
  const a = t(start);
  const b = t(end);
  // "4:30–5:30 PM" when both share AM/PM.
  const [aT, aP] = a.split(' ');
  const [bT, bP] = b.split(' ');
  return aP === bP ? `${aT}–${bT} ${bP}` : `${a}–${b}`;
}

function initials(name: string): string {
  const p = name.replace(/\./g, '').split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? '') + (p[1]?.[0] ?? '')).toUpperCase() || '?';
}

export function shareBase(): string {
  const env = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (env) return env;
  return typeof window !== 'undefined' ? window.location.origin : '';
}

const FORMAT_LABEL: Record<string, string> = { online: 'Online', physical: 'In person', hybrid: 'Online & in person' };

/** The class hub's sections, embedded below the overview. */
export type ClassTab = 'stream' | 'sessions' | 'roster' | 'payments' | 'settings' | 'analytics';

export default function TutorClassManageV2({ classId, onUnavailable, renderTabs }: {
  classId: string;
  onUnavailable: () => void;
  /**
   * The hub's tab section (Stream / Sessions / Students / Settings / Analytics),
   * rendered full width under the overview. When absent the overview falls back
   * to its own roster table and a list of links into the hub.
   */
  renderTabs?: (tab: ClassTab, setTab: (t: ClassTab) => void) => ReactNode;
}) {
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [isError, setError] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Pause opens the pause control directly (it used to open Settings on the
  // Display section, where the control is not, so the button did nothing).
  const [pauseOpen, setPauseOpen] = useState(false);
  const searchParams = useSearchParams();
  const { profile } = useProfile();
  // m11: straight after the create flow (form → scheduling pop-up).
  const [justCreated, setJustCreated] = useState(() => searchParams?.get('created') === '1');
  const closeLive = () => {
    setJustCreated(false);
    router.replace(`/tutor/classes/${classId}`);
  };

  const load = useCallback(async () => {
    setError(false);
    try {
      const res = await fetch(`/api/tutor/classes/${classId}/overview`, { cache: 'no-store' });
      // Not this tutor's class (or an admin entering as tutor): the full hub
      // has its own access rules, so hand over to it.
      if (res.status === 404 || res.status === 403) {
        onUnavailable();
        return;
      }
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not load class');
      setData(json.data as Overview);
    } catch {
      setError(true);
    }
  }, [classId, onUnavailable]);
  useEffect(() => {
    load();
  }, [load]);

  // Opening the class counts as teacher activity for the 90-day rule. Only the
  // old class view sent this, so new-UI tutors looked inactive. The route
  // ignores non-owners and logs at most one visit a day.
  useEffect(() => {
    fetch(`/api/groups/${classId}/visit`, { method: 'POST' }).catch(() => {});
  }, [classId]);

  // Keep-active warning for this class, if one is running (21 Nov 2026 sprint).
  const [warning, setWarning] = useState<{ rule: 'no_students' | 'inactive'; archiveOn: string } | null>(null);
  const [keepState, setKeepState] = useState<'idle' | 'saving' | 'kept' | 'failed'>('idle');
  const keepRef = useRef<HTMLDivElement>(null);
  const wantKeep = searchParams?.get('keepActive') === '1';
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/tutor/class-activity', { cache: 'no-store' });
        const json = await res.json();
        if (cancelled || !res.ok || !json?.success) return;
        const w = (json.data.warnings ?? []).find((x: any) => x.groupId === classId);
        setWarning(w ? { rule: w.rule, archiveOn: w.archiveOn } : null);
      } catch {
        /* the banner is an extra */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [classId]);
  useEffect(() => {
    if (wantKeep && (warning || keepState === 'kept')) keepRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [wantKeep, warning, keepState]);
  const keepActive = async () => {
    setKeepState('saving');
    try {
      const res = await fetch(`/api/groups/${classId}/keep-active`, { method: 'POST' });
      if (!res.ok) throw new Error();
      setKeepState('kept');
      setWarning(null);
    } catch {
      setKeepState('failed');
    }
  };

  // With the hub's tabs embedded below (renderTabs), every "go to X" button
  // switches that section in place and scrolls to it. Without them, the old
  // behaviour: open the full hub at that tab.
  const [tab, setTab] = useState<ClassTab>('stream');
  const tabsRef = useRef<HTMLDivElement>(null);
  const hub = (t: ClassTab) => {
    if (!renderTabs) { router.push(`/tutor/classes/${classId}?tab=${t}`); return; }
    setTab(t);
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const share = useMemo(() => {
    if (!data) return null;
    const url = `${shareBase()}/student/explore/${classId}`;
    const when = data.class.schedule ? ` We meet ${data.class.schedule.replace(' · ', ' at ')}.` : '';
    const message = `Hi! I'm teaching ${data.class.name} on iTutor.${when} You can see the details and join here: ${url}`;
    return { url, message };
  }, [data, classId]);

  if (isError) {
    return (
      <Card title="This class didn't load" body="Check your connection and try again.">
        <Button variant="outline" size="md" onClick={() => load()}>
          Try again
        </Button>
      </Card>
    );
  }
  if (!data || !share) {
    return (
      <div aria-busy className="flex flex-col gap-ds-3">
        <div className="h-6 w-28 animate-pulse rounded-ds-sm bg-surface-sunken" />
        <div className="h-40 animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-48 animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  }

  const c = data.class;
  const label = c.subject || c.name;
  const tag = STATE_TAG[c.state];
  const free = !(c.price > 0);
  const nextText = data.next ? `${shortDate(data.next.start)} · ${timeRange(data.next.start, data.next.end)}` : null;
  const seatText = c.seats ? `${c.students} of ${c.seats}` : `${c.students}`;
  // The register (m24): the session under way or starting within 30 minutes,
  // otherwise the one that last ended.
  const registerId =
    data.next && new Date(data.next.start).getTime() - Date.now() <= 30 * 60_000 ? data.next.id : data.lastId;
  const enrolment = data.class.enrolmentClosedUntil
    ? `Closed until ${shortDate(data.class.enrolmentClosedUntil)}`
    : c.state === 'draft'
      ? 'Not published'
      : c.state === 'full'
        ? 'Full'
        : c.visibility === 'private'
          ? 'Open · invite only'
          : 'Open';
  const enrolmentLine =
    c.state === 'draft'
      ? 'Draft · families cannot see this class yet'
      : data.class.enrolmentClosedUntil
        ? `Enrolment closed until ${shortDate(data.class.enrolmentClosedUntil)}`
        : c.state === 'full'
          ? `Full · ${seatText} seats taken`
          : `${c.visibility === 'private' ? 'Open · invite only' : 'Enrolment is open'} · ${c.seats ? `${seatText} seats taken` : `${c.students} enrolled`}`;
  const metaLine = [
    c.schedule,
    c.price > 0 ? `${money(c.price)}/${c.priceUnit ?? 'month'}` : 'Free',
    c.format ? FORMAT_LABEL[c.format] : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const fixCard =
    c.state === 'fix' ? (
      <Card tone="alert" tag={<Tag tone="warning">Fix this class</Tag>} title={`${c.name} is missing a session`}
        body={
          data.lastEnded
            ? `The last session was ${shortDate(data.lastEnded)}. Add the next one so families can see when it meets.`
            : 'Add a session so families can see when it meets.'
        }
      >
        <Button variant="dark" size="md" onClick={() => hub('sessions')}>
          Add a session
        </Button>
      </Card>
    ) : null;

  const requestsCard =
    data.requests.length > 0 ? (
      <Card
        tag={<Tag tone="warning">Request</Tag>}
        title={
          data.requests.length === 1
            ? `${data.requests[0].name} asked to join`
            : `${data.requests.length} students asked to join`
        }
        body="Approve or decline from the students list."
      >
        <Button variant="outline" size="md" onClick={() => hub('roster')}>
          Review requests
        </Button>
      </Card>
    ) : null;

  const rosterEmpty = (
    <p className="m-0 py-ds-2 text-[14px] text-ink-muted">
      No students yet. Share the class link with families you teach so they can join.
    </p>
  );

  return (
    <div className="flex flex-col gap-ds-4">
      <div className="flex flex-col gap-ds-2">
        <Link href="/tutor/classes" className="w-fit text-[14px] font-extrabold text-ink-muted no-underline hover:text-ink">
          ← Back to classes
        </Link>
        <div className="flex items-center justify-between gap-ds-3">
          <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Manage class</h1>
          <Button variant="outline" size="md" onClick={() => hub('settings')}>
            Edit class
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-ds-4 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-ds-5">
        <div className="flex min-w-0 flex-col gap-ds-4">
          {/* The class (m10 hero / d03 header card). */}
          <Card className="gap-ds-3">
            <div className="flex items-start gap-ds-3">
              <SubjectTile code={subjectCode(label)} color={subjectColor(label)} size={56} className="text-[16px] font-black" />
              <div className="min-w-0 flex-1">
                <div className="font-display text-[18px] font-extrabold leading-6">{c.name}</div>
                <div className="text-[14px] font-bold leading-5 text-ink-muted">
                  {classTypeLine({ level: c.level ?? null, capacity: c.seats })}
                </div>
                <div className="text-[13px] leading-[18px] text-ink-muted">{metaLine}</div>
                <div className="mt-ds-2 flex flex-wrap gap-ds-2">
                  <Tag tone={tag.tone}>{c.state === 'paused' && c.pause?.end ? `Paused until ${shortDate(c.pause.end)}` : tag.label}</Tag>
                  {c.state !== 'paused' && c.pause && !c.pause.active ? (
                    <Tag tone="warning">
                      {c.pause.start ? `Break from ${shortDate(c.pause.start)}` : 'Break booked'}
                      {c.pause.end ? ` to ${shortDate(c.pause.end)}` : ''}
                    </Tag>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Phone (m10): two lines. Desktop (d03): three facts. */}
            <div className="flex flex-col gap-[2px] bw-t-hair border-line-soft pt-ds-3 lg:hidden">
              <span className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">Next session</span>
              <span className={cn('text-[15px] font-extrabold', !nextText && 'text-danger')}>{nextText ?? 'None scheduled'}</span>
              <span className="text-[13px] text-ink-muted">{enrolmentLine}</span>
            </div>
            <dl className="m-0 hidden grid-cols-3 gap-ds-3 bw-t-hair border-line-soft pt-ds-3 lg:grid">
              <Fact label="Next session" value={nextText ?? 'None scheduled'} danger={!nextText && c.state !== 'draft'} />
              <Fact label="Seats" value={c.state === 'draft' ? '—' : seatText} />
              <Fact label="Enrolment" value={enrolment} />
            </dl>

            <div className="flex flex-wrap gap-ds-2">
              <Button variant="primary" size="md" onClick={() => setShareOpen(true)}>
                Add students
              </Button>
              <Button variant="outline" size="md" onClick={() => setPauseOpen(true)}>
                {data.class.enrolmentClosedUntil || c.pause || c.state === 'paused' ? 'Manage break' : 'Pause'}
              </Button>
              {registerId && data.roster.length > 0 ? (
                <Button variant="outline" size="md" onClick={() => router.push(`/tutor/classes/${classId}/sessions/${registerId}/attendance`)}>
                  Take attendance
                </Button>
              ) : null}
            </div>
          </Card>

          {warning || keepState === 'kept' ? (
            <div ref={keepRef}>
              {keepState === 'kept' ? (
                <Card tag={<Tag tone="brand">Kept active</Tag>} title={`${c.name} stays live`} body="You have another 30 days before we check in again." />
              ) : warning ? (
                <Card
                  tone="alert"
                  tag={<Tag tone="warning">Archives {shortDate(warning.archiveOn)}</Tag>}
                  title={warning.rule === 'no_students' ? `${c.name} has no students yet` : `No recent activity on ${c.name}`}
                  body={
                    warning.rule === 'no_students'
                      ? 'Share the link on WhatsApp, check the price and description, and add sessions so families can see when it runs. If nothing changes we will archive it; nothing is deleted and you can bring it back in one tap.'
                      : 'Classes with no activity for 90 days are archived. Nothing is deleted and you can bring it back in one tap.'
                  }
                >
                  <div className="flex flex-wrap items-center gap-ds-2">
                    <Button variant="dark" size="md" disabled={keepState === 'saving'} onClick={keepActive}>
                      {keepState === 'saving' ? 'Saving…' : 'Keep my class active'}
                    </Button>
                    {warning.rule === 'no_students' ? (
                      <Button variant="outline" size="md" onClick={() => setShareOpen(true)}>
                        Share the class
                      </Button>
                    ) : null}
                  </div>
                  {keepState === 'failed' ? (
                    <p role="alert" className="m-0 text-[14px] font-extrabold text-danger">That didn&rsquo;t save. Try again.</p>
                  ) : null}
                </Card>
              ) : null}
            </div>
          ) : null}
          {fixCard}
          {requestsCard}

          {/* Roster: list on phones (m10), table on desktop (d03). Replaced by
              the embedded Students tab when renderTabs is given. */}
          {!renderTabs && (<>
          <section className="flex flex-col gap-ds-2">
            <div className="flex items-baseline justify-between">
              <h2 className="m-0 font-display text-[18px] font-extrabold text-ink">Students</h2>
              <button
                type="button"
                onClick={() => hub('roster')}
                className="border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-brand-edge cursor-pointer"
              >
                Roster
              </button>
            </div>
            <Card className="lg:hidden">
              {data.roster.length === 0 ? (
                rosterEmpty
              ) : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {data.roster.map((r, i) => {
                    const l = enrolmentLabels(r.status, free);
                    return (
                      <li key={r.id} className={cn('flex items-center gap-ds-3 py-ds-2', i > 0 && 'bw-t-hair border-line-soft')}>
                        <Avatar label={r.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-extrabold leading-5">{r.name}</span>
                          <span className="block text-[13px] leading-[18px] text-ink-muted">{l.line}</span>
                        </span>
                        <Tag tone={l.tone}>{l.tag}</Tag>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Card className="hidden lg:flex">
              {data.roster.length === 0 ? (
                rosterEmpty
              ) : (
                <table className="w-full border-collapse text-left text-[14px]">
                  <thead>
                    <tr className="text-[12px] uppercase tracking-[0.04em] text-ink-muted">
                      {['Learner', 'Enrolment', 'Payment', 'Access'].map((h) => (
                        <th key={h} className="bw-b-hair border-line-soft py-ds-2 pr-ds-3 font-extrabold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.roster.map((r) => {
                      const l = enrolmentLabels(r.status, free);
                      const cell = 'bw-b-hair border-line-soft py-ds-3 pr-ds-3 align-middle';
                      return (
                        <tr key={r.id}>
                          <td className={cell}>
                            <span className="font-extrabold">{r.name}</span>
                            {r.parent ? <span className="text-ink-muted"> · parent {r.parent}</span> : null}
                          </td>
                          <td className={cn(cell, 'whitespace-nowrap')}>
                            {r.status === 'PENDING_PAYMENT' ? 'Checkout started' : r.enrolledAt ? `Enrolled ${shortDate(r.enrolledAt)}` : 'Enrolled'}
                          </td>
                          <td className={cell}>
                            <Tag tone={PAY_TONE[l.payment] ?? 'outline'}>{l.payment}</Tag>
                          </td>
                          <td className={cn(cell, 'whitespace-nowrap')}>{l.access}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </section>

          {/* Everything else the class hub does, so nothing is lost. */}
          <section className="flex flex-col gap-ds-2">
            <h2 className="m-0 font-display text-[18px] font-extrabold text-ink">Class tools</h2>
            <NavRow title="Sessions & schedule" meta="Add, move or cancel sessions; meeting link" onClick={() => hub('sessions')} />
            <NavRow title="Students & requests" meta="Approve requests, add a student you teach, remove" onClick={() => hub('roster')} />
            <NavRow title="Stream" meta="Posts and announcements for the class" onClick={() => hub('stream')} />
            <NavRow title="Settings" meta="Details, price, visibility, pause, archive" onClick={() => hub('settings')} />
          </section>
          </>)}
        </div>

        {/* Desktop right rail (d03): the share card, then the class's
            WhatsApp group and Google Classroom. On phones the community card
            sits under the class card instead (rendered just below). */}
        <aside className="hidden lg:flex lg:flex-col lg:gap-ds-4">
          <ShareCard message={share.message} url={share.url} />
          <CommunityCard whatsapp={c.whatsappLink ?? null} classroom={c.classroomLink ?? null} onEdit={() => hub('settings')} />
        </aside>
        <div className="lg:hidden">
          <CommunityCard whatsapp={c.whatsappLink ?? null} classroom={c.classroomLink ?? null} onEdit={() => hub('settings')} />
        </div>
      </div>

      {/* The class hub's sections, full width — the old page's lower layout. */}
      {renderTabs ? (
        <div ref={tabsRef} className="scroll-mt-ds-4">
          {renderTabs(tab, setTab)}
        </div>
      ) : null}

      {/* m11 — only when it really is live: published and with a session. */}
      <Sheet
        open={justCreated && c.status === 'PUBLISHED' && Boolean(data.next)}
        onClose={closeLive}
        title="Your class is live"
        // No "Not now": the sheet's X closes it (owner, 2026-11-16).
      >
        <div>
          <Tag tone="brand">Published</Tag>
        </div>
        <div className="flex items-center gap-ds-3 rounded-ds-card bw-hair border-border p-ds-3">
          <SubjectTile code={subjectCode(label)} color={subjectColor(label)} size={48} className="text-[15px] font-black" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-extrabold">{c.name}</div>
            <div className="flex items-center gap-[6px] text-[13px] text-ink-muted">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[9px] font-extrabold text-ink">{parentInitials(profile)}</span>
              {profile?.display_name || profile?.full_name}
            </div>
            <div className="text-[13px] text-ink-muted">
              {[c.format ? FORMAT_LABEL[c.format] : null, c.schedule].filter(Boolean).join(' · ')}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="font-display text-[15px] font-extrabold tabular-nums">{c.price > 0 ? money(c.price) : 'Free'}</div>
            <div className="text-[11px] font-bold text-ink-muted">
              {c.price > 0 ? 'per month · ' : ''}
              {c.seats ?? '∞'} seats
            </div>
          </div>
        </div>
        <div className="text-[14px] font-extrabold">Message to share</div>
        <ShareCard message={share.message} url={share.url} bare />
      </Sheet>

      <Sheet open={pauseOpen} onClose={() => setPauseOpen(false)} title={c.pause || c.state === 'paused' ? 'Class break' : 'Pause class'}>
        <ClassPausePanel classId={classId} onChanged={() => void load()} />
      </Sheet>

      <Sheet open={shareOpen} onClose={() => setShareOpen(false)} title="Add students">
        <p className="m-0 text-[14px] leading-5 text-ink-muted">
          Send families you already teach the class link. Nobody is enrolled or charged until they join and pay themselves.
        </p>
        <ShareCard message={share.message} url={share.url} bare />
        <button
          type="button"
          onClick={() => { setShareOpen(false); hub('roster'); }}
          className="w-fit border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink underline cursor-pointer"
        >
          Add a student who already has an account
        </button>
      </Sheet>
    </div>
  );
}

/**
 * The class's WhatsApp group and Google Classroom, as set in Settings. Families
 * see that a class has them on its marketplace page (a selling point); only
 * the tutor and enrolled students get the links themselves.
 */
function CommunityCard({ whatsapp, classroom, onEdit }: { whatsapp: string | null; classroom: string | null; onEdit: () => void }) {
  const rows: Array<{ label: string; href: string | null; icon: ReactNode }> = [
    { label: 'WhatsApp group', href: whatsapp, icon: <WhatsappLogo size={20} weight="bold" aria-hidden /> },
    { label: 'Google Classroom', href: classroom, icon: <GoogleLogo size={20} weight="bold" aria-hidden /> },
  ];
  return (
    <Card title="Class community" className="gap-ds-3">
      <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-ds-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-ink">{r.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-extrabold leading-5">{r.label}</span>
              {r.href ? (
                <a href={r.href} target="_blank" rel="noopener noreferrer" className="block truncate text-[13px] text-ink-muted underline">
                  {r.href.replace(/^https?:\/\//, '')}
                </a>
              ) : (
                <span className="block text-[13px] text-ink-muted">Not connected</span>
              )}
            </span>
            {r.href ? <Tag tone="brand">Connected</Tag> : null}
          </li>
        ))}
      </ul>
      <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
        Families see these on your class page. Enrolled students get the links.
      </p>
      <Button variant="outline" size="md" onClick={onEdit}>
        {whatsapp || classroom ? 'Edit links' : 'Add links'}
      </Button>
    </Card>
  );
}

function Fact({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">{label}</dt>
      <dd className={cn('m-0 text-[15px] font-extrabold', danger && 'text-danger')}>{value}</dd>
    </div>
  );
}

function Avatar({ label }: { label: string }) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-sunken font-display text-[13px] font-extrabold text-ink">
      {initials(label)}
    </span>
  );
}

export function ShareCard({ message, url, bare }: { message: string; url: string; bare?: boolean }) {
  // The device's share menu (WhatsApp, Messages, Mail…) where the browser has
  // one, the clipboard elsewhere. Owner, 2026-11-16.
  const [canShare, setCanShare] = useState(false);
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => setCanShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function'), []);
  const share = async () => {
    const r = await shareOrCopy({ title: 'Join my class on iTutor', text: message, url });
    if (r === 'copied' || r === 'failed') {
      setState(r);
      setTimeout(() => setState('idle'), 2500);
    }
  };
  const body = (
    <>
      <p className="m-0 rounded-ds-sm bg-surface-sunken p-ds-3 text-[14px] leading-5 text-ink [overflow-wrap:anywhere]">{message}</p>
      <div className="flex flex-col gap-ds-2">
        <Button
          variant="primary"
          size="md"
          block
          onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')}
        >
          Share on WhatsApp
        </Button>
        <Button variant="outline" size="md" block onClick={share}>
          {state === 'copied' ? 'Message copied' : state === 'failed' ? "Couldn't copy: copy it above" : canShare ? 'Share…' : 'Copy message'}
        </Button>
      </div>
    </>
  );
  if (bare) return <div className="flex flex-col gap-ds-3">{body}</div>;
  return (
    <Card title="Share this class" className="gap-ds-3">
      {body}
    </Card>
  );
}
