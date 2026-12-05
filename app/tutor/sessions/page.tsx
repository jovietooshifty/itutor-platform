'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Video, MessageSquare, CheckCircle2, Star, Users, Calendar, ChevronDown, ChevronUp } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import TutorShell from '@/components/tutor/TutorShell';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import TutorV2Shell from '@/components/tutor/v2/TutorV2Shell';
import { markClassJoin } from '@/lib/attendance/markClassJoin';

type SessionRow = {
  id: string;
  bookingId: string;
  date: string;
  endDate: string;
  durationMin: number;
  subject: string;
  studentName: string;
  studentId: string | null;
  joinUrl: string | null;
  status: 'upcoming' | 'past' | 'pending';
  cancelled: boolean;
  attendance: 'attended' | 'no_show' | 'cancelled' | null;
  paymentStatus: 'paid' | 'pending' | 'overdue' | null;
  reviewed: boolean;
};

type ClassSessionRow = {
  id: string;
  groupId: string;
  className: string;
  date: string;
  durationMin: number;
  type: 'class';
};

type GroupFolder = {
  groupId: string;
  className: string;
  sessions: ClassSessionRow[];
  nextDate: string;
};

export default function TutorSessionsPage() {
  if (isNewUiEnabled()) {
    // Owner 2026-11-16: the new UI has no Sessions page. Old links (emails,
    // notifications, /tutor/sessions/[id]) land on Classes instead.
    return (
      <TutorV2Shell width="wide" title="Classes">
        <ToClasses />
      </TutorV2Shell>
    );
  }
  return (
    <TutorShell>
      <SessionsContent />
    </TutorShell>
  );
}

function ToClasses() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/tutor/classes');
  }, [router]);
  return null;
}

function SessionsContent() {
  const { profile } = useProfile();
  const [tab, setTab] = useState<'upcoming' | 'past' | 'pending'>('upcoming');
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [classSessions, setClassSessions] = useState<ClassSessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!profile?.id) return;
    fetchSessions(profile.id);
    fetchClassSessions(profile.id);
  }, [profile?.id]);

  async function fetchClassSessions(tutorId: string) {
    try {
      const { data: groups, error } = await supabase
        .from('groups')
        .select('id, name')
        .eq('tutor_id', tutorId)
        .is('archived_at', null);
      if (error || !groups?.length) return;
      const all: ClassSessionRow[] = [];
      await Promise.all(groups.map(async (grp: any) => {
        try {
          const sRes = await fetch(`/api/groups/${grp.id}/sessions`, { cache: 'no-store' });
          if (!sRes.ok) return;
          const { sessions } = await sRes.json();
          for (const s of sessions ?? []) {
            for (const o of s.occurrences ?? []) {
              const dt = o.scheduled_start_at;
              if (!dt) continue;
              all.push({ id: o.id, groupId: grp.id, className: grp.name, date: dt, durationMin: s.duration_minutes ?? 60, type: 'class' });
            }
          }
        } catch { /* skip */ }
      }));
      setClassSessions(all.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()));
    } catch { /* non-critical */ }
  }

  async function fetchSessions(_tutorId: string) {
    setLoading(true);
    try {
      const res = await fetch('/api/tutor/sessions', { cache: 'no-store' });
      if (!res.ok) throw new Error(await res.text());
      const json = await res.json();
      setRows(json.sessions ?? []);
    } catch (err) {
      console.error('Failed to load sessions:', err);
    } finally {
      setLoading(false);
    }
  }

  const filtered = useMemo(() => {
    return rows
      .filter((r) => r.status === tab)
      .sort((a, b) => {
        if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
        return tab === 'past'
          ? new Date(b.date).getTime() - new Date(a.date).getTime()
          : new Date(a.date).getTime() - new Date(b.date).getTime();
      });
  }, [rows, tab]);

  const now = new Date();
  const upcomingClassSessions = classSessions.filter((cs) => new Date(cs.date) > now);
  const pastClassSessions = classSessions.filter((cs) => new Date(cs.date) <= now);

  // Build group folders from class sessions for the current tab
  const activeClassSessions = tab === 'upcoming' ? upcomingClassSessions : tab === 'past' ? pastClassSessions : [];
  const groupMap = new Map<string, GroupFolder>();
  for (const cs of activeClassSessions) {
    if (!groupMap.has(cs.groupId)) {
      groupMap.set(cs.groupId, { groupId: cs.groupId, className: cs.className, sessions: [], nextDate: cs.date });
    }
    groupMap.get(cs.groupId)!.sessions.push(cs);
  }
  const groupFolders = Array.from(groupMap.values()).map((g) => ({
    ...g,
    sessions: g.sessions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
    nextDate: g.sessions[0]?.date ?? '',
  }));

  // Unified list sorted by nearest date
  type ListItem =
    | { kind: 'group'; folder: GroupFolder; sortDate: string }
    | { kind: 'session'; row: SessionRow; sortDate: string };

  const listItems: ListItem[] = [
    ...(tab !== 'pending' ? groupFolders.map((f) => ({ kind: 'group' as const, folder: f, sortDate: f.nextDate })) : []),
    ...filtered.map((r) => ({ kind: 'session' as const, row: r, sortDate: r.date })),
  ].sort((a, b) => {
    const ta = a.sortDate ? new Date(a.sortDate).getTime() : Infinity;
    const tb = b.sortDate ? new Date(b.sortDate).getTime() : Infinity;
    return tab === 'past' ? tb - ta : ta - tb;
  });

  const counts = {
    upcoming: rows.filter((r) => r.status === 'upcoming').length + groupFolders.filter(() => tab === 'upcoming').length,
    past: rows.filter((r) => r.status === 'past').length + (tab === 'past' ? groupFolders.length : pastClassSessions.length > 0 ? 1 : 0),
    pending: rows.filter((r) => r.status === 'pending').length,
  };

  // Recompute counts properly outside of tab dependency
  const upcomingGroupCount = (() => {
    const m = new Map<string, boolean>();
    upcomingClassSessions.forEach((cs) => m.set(cs.groupId, true));
    return m.size;
  })();
  const pastGroupCount = (() => {
    const m = new Map<string, boolean>();
    pastClassSessions.forEach((cs) => m.set(cs.groupId, true));
    return m.size;
  })();

  const tabCounts = {
    upcoming: rows.filter((r) => r.status === 'upcoming').length + upcomingGroupCount,
    past: rows.filter((r) => r.status === 'past').length + pastGroupCount,
    pending: rows.filter((r) => r.status === 'pending').length,
  };

  return (
    <div className="max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl lg:text-3xl font-bold text-ink">Sessions</h1>
        <p className="text-sm text-muted-foreground mt-1">Upcoming, past and pending tutoring sessions.</p>
      </header>

      <div className="inline-flex rounded-lg border border-border bg-card p-1">
        {(['upcoming', 'past', 'pending'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={cn('inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-semibold capitalize',
              tab === t ? 'bg-brand text-white' : 'text-muted-foreground hover:text-ink')}>
            {t}
            <span className={cn('text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-full', tab === t ? 'bg-white/20 text-white' : 'bg-muted text-muted-foreground')}>{tabCounts[t]}</span>
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card divide-y divide-border">
        {loading ? (
          <div className="p-10 text-center text-sm text-muted-foreground">Loading sessions…</div>
        ) : listItems.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">
            {tab === 'upcoming' ? 'No upcoming sessions.' : tab === 'past' ? 'No past sessions yet.' : 'No pending requests.'}
          </div>
        ) : (
          <>
            {listItems.map((item) => {
              if (item.kind === 'group') {
                const { folder } = item;
                const isExpanded = expandedGroups.has(folder.groupId);
                const nextD = folder.nextDate ? new Date(folder.nextDate) : null;
                const nextLabel = nextD
                  ? `${nextD.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${nextD.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                  : '';
                return (
                  <div key={`group-${folder.groupId}`} className="overflow-hidden">
                    {/* Folder header */}
                    <button
                      className="w-full p-4 flex items-center gap-3 text-left hover:bg-muted/30 transition"
                      onClick={() => setExpandedGroups((prev) => {
                        const next = new Set(prev);
                        isExpanded ? next.delete(folder.groupId) : next.add(folder.groupId);
                        return next;
                      })}
                    >
                      <div className="size-12 rounded-xl grid place-items-center text-center shrink-0 bg-brand/10 text-brand-deep">
                        <Users className="size-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-ink flex items-center gap-2">
                          {folder.className}
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-soft text-forest flex items-center gap-1">
                            <Users className="size-3" /> Group class
                          </span>
                        </div>
                        {nextLabel && (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                            <Calendar className="size-3" />
                            Next: {nextLabel} · {folder.sessions.length} session{folder.sessions.length !== 1 ? 's' : ''}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 text-muted-foreground">
                        {isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                      </div>
                    </button>

                    {/* Expanded sessions */}
                    {isExpanded && (
                      <div className="border-t border-border divide-y divide-border">
                        {folder.sessions.map((cs) => {
                          const d = new Date(cs.date);
                          const durLabel = cs.durationMin < 60 ? `${cs.durationMin}m` : cs.durationMin % 60 === 0 ? `${cs.durationMin / 60}h` : `${Math.floor(cs.durationMin / 60)}h ${cs.durationMin % 60}m`;
                          return (
                            <div key={cs.id} className="px-4 py-3 flex items-center gap-3 bg-muted/20">
                              <div className="size-10 rounded-lg grid place-items-center text-center shrink-0 bg-brand/10 text-brand-deep text-[11px]">
                                <div className="leading-tight">
                                  <div className="font-bold uppercase">{d.toLocaleString(undefined, { month: 'short' })}</div>
                                  <div className="font-bold tabular-nums">{d.getDate()}</div>
                                </div>
                              </div>
                              <div className="flex-1 min-w-0 text-xs text-muted-foreground">
                                {d.toLocaleDateString(undefined, { weekday: 'short' })} · {d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {durLabel}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <TutorClassJoinButton groupId={cs.groupId} />
                                <a href={`/tutor/classes/${cs.groupId}`}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-muted">
                                  View class
                                </a>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              // 1:1 session row
              const s = item.row;
              const d = new Date(s.date);
              return (
                <div key={s.id} className={cn('p-4 flex flex-col sm:flex-row sm:items-center gap-3', s.cancelled && 'opacity-60')}>
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className={cn(
                      'size-12 rounded-xl grid place-items-center text-center shrink-0',
                      s.cancelled ? 'bg-coral-soft text-coral' : 'bg-brand/10 text-brand-deep'
                    )}>
                      <div className="leading-tight">
                        <div className="text-[10px] uppercase font-bold">{d.toLocaleString(undefined, { month: 'short' })}</div>
                        <div className="text-base font-bold tabular-nums">{d.getDate()}</div>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className={cn('font-semibold truncate flex items-center gap-2', s.cancelled ? 'text-muted-foreground line-through' : 'text-ink')}>
                        {s.subject}
                        {s.cancelled && <span className="no-underline text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-coral-soft text-coral">Cancelled</span>}
                        {!s.cancelled && s.attendance === 'no_show' && <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-coral-soft text-coral">No-show</span>}
                        {!s.cancelled && s.attendance === 'attended' && <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-soft text-brand-deep">Attended</span>}
                      </div>
                      <div className={cn('text-xs text-muted-foreground truncate', s.cancelled && 'line-through')}>
                        {s.studentName} · {d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {s.durationMin}m
                        {!s.cancelled && s.paymentStatus && <> · <PayPill status={s.paymentStatus} /></>}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {s.cancelled ? (
                      <Link href={`/tutor/bookings/${s.bookingId}`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted">View</Link>
                    ) : (
                      <>
                        {tab === 'upcoming' && (
                          <>
                            <Link href={`/tutor/bookings/${s.bookingId}`} className="size-9 grid place-items-center rounded-lg border border-border hover:bg-muted text-muted-foreground" title="Open thread">
                              <MessageSquare className="size-4" />
                            </Link>
                            {s.joinUrl ? (
                              <a href={s.joinUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:bg-brand/90">
                                <Video className="size-4" /> Join
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground px-3">No link</span>
                            )}
                          </>
                        )}
                        {tab === 'past' && (
                          <>
                            {!s.reviewed && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Star className="size-3.5" /> Awaiting review</span>}
                            <Link href={`/tutor/bookings/${s.bookingId}`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted">View</Link>
                          </>
                        )}
                        {tab === 'pending' && (
                          <Link href={`/tutor/bookings/${s.bookingId}`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:bg-brand/90">
                            <CheckCircle2 className="size-4" /> Review request
                          </Link>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

function PayPill({ status }: { status: 'paid' | 'pending' | 'overdue' }) {
  const m = { paid: 'text-brand-deep', pending: 'text-amber-600', overdue: 'text-coral' }[status];
  return <span className={cn('font-semibold capitalize', m)}>{status}</span>;
}

function TutorClassJoinButton({ groupId }: { groupId: string }) {
  const [loading, setLoading] = useState(false);

  const join = async () => {
    markClassJoin(groupId); // attendance: proves the session ran
    // Open the tab now, while we are still inside the click. The POST can
    // take a few seconds when it has to mint a Meet room, and a window.open
    // that runs after an await is no longer tied to a user gesture, so popup
    // blockers swallowed it and Join looked dead. The blank tab is pointed
    // at the link once it arrives.
    const w = window.open('about:blank', '_blank');
    setLoading(true);
    try {
      let res = await fetch(`/api/groups/${groupId}/meeting-link`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      let json = await res.json().catch(() => ({}));
      // No current link (none yet, or its 30 days are up): Join never makes
      // one by itself. The tutor says so here, and only then is one generated.
      if (res.status === 409 && json?.code === 'link_needs_generating') {
        if (!window.confirm(`${json.error}\n\nGenerate the link now?`)) {
          w?.close();
          return;
        }
        res = await fetch(`/api/groups/${groupId}/meeting-link`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ generate: true }),
        });
        json = await res.json().catch(() => ({}));
      }
      // An expired Google/Zoom token: send the tutor to reconnect, as the
      // class page's Join does, rather than alerting the bare code.
      if (res.status === 401 && json?.error === 'token_expired' && json?.reconnectUrl) {
        w?.close();
        window.location.href = json.reconnectUrl;
        return;
      }
      const url = json?.join_url;
      // The tab we opened is about:blank, which shares this page's origin,
      // so only ever send it to a web address. Class links are https-only
      // in the database; this keeps that true here even if one slips by.
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        if (w && !w.closed) {
          w.opener = null;
          w.location.href = url;
        } else {
          // Blocked anyway, or the tutor closed the blank tab while the link
          // was being made: open it now, or go there in this tab rather than
          // do nothing.
          // No 'noopener' in the features: with it window.open returns null even
          // when the tab opened, which is indistinguishable from being blocked.
          const again = window.open(url, '_blank');
          if (again) again.opener = null;
          else window.location.href = url;
        }
      } else {
        // Includes the 422 for a class in own-link mode with no link saved
        // yet: its error text tells the tutor where to add one.
        w?.close();
        alert(json?.error ?? 'Could not generate meeting link');
      }
    } catch {
      w?.close();
      alert('Could not get meeting link');
    } finally {
      setLoading(false);
    }
  };

  return (
    <button onClick={join} disabled={loading}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand/90 disabled:opacity-60">
      <Video className="size-4" /> {loading ? 'Getting link…' : 'Join'}
    </button>
  );
}
