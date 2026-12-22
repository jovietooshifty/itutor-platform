'use client';

import { Suspense, useEffect, useRef, useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  BookOpen, Globe, Lock, Plus, Users, Search,
  TrendingUp, Eye, Settings as SettingsIcon,
  MoreVertical, Calendar as CalendarIcon, Trash2,
  Sparkles, Share2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { useTutorCompletion } from '@/lib/hooks/useTutorCompletion';
import { supabase } from '@/lib/supabase/client';
import TutorShell from '@/components/tutor/TutorShell';
import { formatLevel } from '@/lib/utils/formatLevel';
import PauseAllClasses from '@/components/tutor/PauseAllClasses';
import ShareClassModal from '@/components/tutor/ShareClassModal';
import TeacherCampaignPanel from '@/components/classMatchWeek/teacher/TeacherCampaignPanel';
import { useTeacherCampaignEntry } from '@/lib/hooks/useTeacherCampaignEntry';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import TutorV2Shell from '@/components/tutor/v2/TutorV2Shell';
import TutorClassesV2 from '@/components/tutor/v2/TutorClassesV2';

type LessonKind = '1on1-oneoff' | '1on1-recurring' | 'group-oneoff' | 'group-recurring';

/**
 * My Classes holds the two things a teacher creates: their own classes, and the
 * free taster sessions of a live campaign. Addressable via ?tab= because the
 * campaign is linked to from the dashboard countdown, from /class-match-week,
 * from the old /tutor/class-match-week and /tutor/business?tab=class-match-week
 * routes, and from email — none of which can click a button.
 */
type WorkspaceTab = 'classes' | 'class-match-week';
type KindFilter = 'all' | 'group' | '1on1';

const LESSON_KIND_META: Record<string, { short: string; chip: string }> = {
  '1on1-oneoff':     { short: '1:1',    chip: 'bg-sky-100 text-sky-700' },
  '1on1-recurring':  { short: '1:1',    chip: 'bg-sky-100 text-sky-700' },
  'group-oneoff':    { short: 'Group',  chip: 'bg-violet-100 text-violet-700' },
  'group-recurring': { short: 'Group',  chip: 'bg-violet-100 text-violet-700' },
};

const GRADIENTS = [
  'from-brand to-emerald-400',
  'from-fuchsia-500 to-purple-500',
  'from-sky-500 to-cyan-400',
  'from-orange-500 to-amber-400',
  'from-rose-500 to-pink-400',
  'from-indigo-500 to-blue-500',
];

type Lesson = {
  id: string;
  title: string;
  subject: string;
  level: string;
  kind: LessonKind;
  capacity: number;
  enrolled: number;
  pricePerSession: number | null;
  visibility: 'public' | 'private';
  thumbnailGradient: string;
  coverImage: string | null;
  totalSessionsRun: number;
  earningsTtd: number;
  nextSessionDate: string | null;
  createdAt: string;
};

export default function TutorLessonsPage() {
  if (isNewUiEnabled()) {
    return (
      <TutorV2Shell width="wide" title="Classes">
        {/* useSearchParams needs a Suspense boundary in the App Router. */}
        <Suspense fallback={null}>
          <TutorClassesV2 />
        </Suspense>
      </TutorV2Shell>
    );
  }
  return (
    <TutorShell>
      {/* useSearchParams needs a Suspense boundary in the App Router. */}
      <Suspense fallback={null}>
        <LessonsContent />
      </Suspense>
    </TutorShell>
  );
}

function LessonsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { profile, loading } = useProfile();
  const completion = useTutorCompletion(profile);

  // Unknown ?tab= values fall back to the classes list rather than rendering
  // nothing, so a stale or mistyped link still lands somewhere useful.
  const requestedTab = searchParams.get('tab');
  const [tab, setTab] = useState<WorkspaceTab>(
    requestedTab === 'class-match-week' ? 'class-match-week' : 'classes'
  );
  const campaign = useTeacherCampaignEntry(profile);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [pendingDelete, setPendingDelete] = useState<Lesson | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!loading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [loading, profile, router]);

  useEffect(() => {
    if (!profile?.id) return;
    fetchLessons(profile.id);
  }, [profile?.id]);

  async function fetchLessons(tutorId: string) {
    try {
      // Use the API endpoint (service client) so session counts + next occurrence
      // are computed server-side, bypassing RLS on group_sessions.
      const apiRes = await fetch(
        `/api/groups?tutor_id=${encodeURIComponent(tutorId)}&limit=100&sortBy=latest`,
        { cache: 'no-store' }
      );
      let apiGroups: any[] = [];
      if (apiRes.ok) {
        const json = await apiRes.json();
        apiGroups = json.groups ?? json.data ?? [];
      }

      // Fallback: direct Supabase query if API fails
      if (apiGroups.length === 0) {
        const { data: groups } = await supabase
          .from('groups').select('*').eq('tutor_id', tutorId)
          .is('archived_at', null).order('created_at', { ascending: false });
        apiGroups = groups ?? [];
      }

      if (apiGroups.length === 0) { setLessons([]); return; }

      // Members and next session come from the tutor's own stats endpoint, not
      // the marketplace listing: when the listing call fell back to the bare
      // `groups` read above, every card showed "0/15 · Next —" for classes
      // with paying students and sessions booked twice a week.
      const stats = new Map<string, { memberCount: number; nextSessionAt: string | null }>();
      try {
        const sRes = await fetch('/api/tutor/class-stats', { cache: 'no-store' });
        if (sRes.ok) {
          const sJson = await sRes.json();
          for (const c of sJson.classes ?? []) stats.set(c.id, c);
        }
      } catch { /* cards fall back to the listing's own figures */ }

      setLessons(apiGroups.map((g: any, i: number): Lesson => ({
        id: g.id,
        title: g.name || 'Untitled class',
        subject: g.subject || '—',
        level: g.form_level || g.level || '—',
        kind: (g.max_students ?? g.maxStudents ?? 20) === 1 ? '1on1-recurring' : 'group-recurring',
        capacity: g.max_students ?? g.maxStudents ?? 0,
        enrolled: stats.get(g.id)?.memberCount ?? g.member_count ?? g.enrollmentCount ?? 0,
        pricePerSession: g.price_per_session ?? g.price_monthly ?? null,
        visibility: g.visibility === 'private' ? 'private' : 'public',
        thumbnailGradient: GRADIENTS[i % GRADIENTS.length],
        coverImage: g.cover_image ?? g.coverImage ?? g.header_image ?? null,
        totalSessionsRun: g.session_count ?? 0,
        earningsTtd: g.estimated_earnings ?? 0,
        nextSessionDate: stats.get(g.id)?.nextSessionAt ?? g.nextSession?.scheduledAt ?? g.next_occurrence?.scheduled_start_at ?? null,
        createdAt: g.created_at,
      })));
    } catch (e) {
      console.error('[fetchLessons] unexpected error:', e);
      setLessons([]);
    }
  }

  const toggleVisibility = async (id: string) => {
    const lesson = lessons.find((l) => l.id === id);
    if (!lesson) return;
    const next = lesson.visibility === 'public' ? 'private' : 'public';
    setLessons((prev) => prev.map((l) => l.id === id ? { ...l, visibility: next } : l));
    const res = await fetch(`/api/classes/${id}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: next }),
    });
    if (!res.ok) {
      setLessons((prev) => prev.map((l) => l.id === id ? { ...l, visibility: lesson.visibility } : l));
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch(`/api/classes/${pendingDelete.id}`, { method: 'DELETE' });
      if (res.ok) {
        setLessons((prev) => prev.filter((l) => l.id !== pendingDelete.id));
        setPendingDelete(null);
        setDeleteConfirmName('');
      } else {
        // e.g. a paying student: say why instead of doing nothing.
        const json = await res.json().catch(() => ({}));
        setDeleteError(json?.message || 'Could not delete this class. Please try again.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const totals = useMemo(() => ({
    classes: lessons.length,
    students: lessons.reduce((s, l) => s + l.enrolled, 0),
    earnings: lessons.reduce((s, l) => s + l.earningsTtd, 0),
  }), [lessons]);

  const visibleLessons = useMemo(() => lessons.filter((l) => {
    if (kind === 'group' && l.kind.startsWith('1on1')) return false;
    if (kind === '1on1' && l.kind.startsWith('group')) return false;
    if (search) {
      const t = search.toLowerCase();
      return l.title.toLowerCase().includes(t) || l.subject.toLowerCase().includes(t);
    }
    return true;
  }), [lessons, kind, search]);

  if (loading) {
    return <div className="min-h-[400px] flex items-center justify-center"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand" /></div>;
  }

  if (!completion.listed) {
    return (
      <div className="max-w-2xl mx-auto mt-12 text-center">
        <div className="size-14 mx-auto rounded-full bg-muted grid place-items-center text-muted-foreground"><Lock className="size-6" /></div>
        <h1 className="mt-4 text-xl font-bold text-ink">
          {tab === 'class-match-week' ? 'Finish your profile to join' : 'My Classes is locked'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {tab === 'class-match-week'
            ? 'Class Match Week puts you in front of families who have never met you, so your profile needs to be complete first. It takes a few minutes.'
            : 'Complete your tutor profile to create and manage your classes.'}
        </p>
        <Link href="/tutor/get-listed" className="mt-5 inline-flex px-5 py-2.5 rounded-lg bg-brand text-white font-semibold hover:bg-brand/90">Complete profile</Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl space-y-8">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Workspace</div>
          <h1 className="text-3xl lg:text-4xl font-bold text-ink mt-1 tracking-tight">My Classes</h1>
          <p className="text-sm text-muted-foreground mt-1.5">Create, manage and grow every class you run on iTutor.</p>
        </div>
        {/* The two things a teacher creates here. The campaign button only
            exists while a campaign is live — the rest of the year it would be a
            button that leads to an empty state. */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Link href="/tutor/classes/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-ink text-white text-sm font-semibold hover:bg-ink/90 shadow-sm">
            <Plus className="size-4" /> Create a class
          </Link>
          {campaign.campaign && (
            campaign.canCreateSession ? (
              <Link href="/tutor/class-match-week/new"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-deep shadow-sm">
                <Sparkles className="size-4" /> Create a Class Match Week session
              </Link>
            ) : (
              /* Not ready yet — joined nothing, or has no class that can host a
                 taster. The campaign tab is the only place that can say which,
                 so send them there rather than to a builder with no choices. */
              <button
                type="button"
                onClick={() => setTab('class-match-week')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-deep shadow-sm">
                <Sparkles className="size-4" /> Create a Class Match Week session
              </button>
            )
          )}
        </div>
      </header>

      {/* Workspace tabs. Underlined rather than the pill group used below for
          the class-kind filter, so the two never read as the same control. */}
      {campaign.campaign && (
        <div className="border-b border-border flex items-center gap-4 sm:gap-6 overflow-x-auto scrollbar-hide">
          {([
            { key: 'classes', label: 'My classes', icon: BookOpen },
            { key: 'class-match-week', label: 'Class Match Week', icon: Sparkles, flag: 'Limited time' },
          ] as { key: WorkspaceTab; label: string; icon: typeof BookOpen; flag?: string }[]).map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={cn(
                  'relative flex items-center gap-1.5 sm:gap-2 pb-3 pt-1 text-[13px] sm:text-sm font-semibold whitespace-nowrap transition',
                  tab === t.key ? 'text-brand-deep' : 'text-muted-foreground hover:text-ink'
                )}>
                <Icon className="size-4" /> {t.label}
                {t.flag && (
                  <span className="rounded-full bg-brand/10 px-1 py-0.5 text-[9px] sm:px-1.5 sm:text-[10px] font-bold uppercase tracking-wide text-brand-deep">
                    {t.flag}
                  </span>
                )}
                {tab === t.key && <span className="absolute -bottom-px left-0 right-0 h-0.5 rounded-full bg-brand" />}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'class-match-week' && <TeacherCampaignPanel profile={profile} />}
      {tab === 'classes' && (
        <>
        {/* Break control and the persistent paused banner. Above the stats because
            a tutor who paused weeks ago and forgot needs to see it before they
            wonder why nobody is enrolling. Renders nothing when they have no
            classes. */}
        <PauseAllClasses />

        {/* Quick stats */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <StatTile icon={<BookOpen className="size-4" />} label="Active classes" value={totals.classes.toString()} tint="brand" />
          <StatTile icon={<Users className="size-4" />} label="Total members" value={totals.students.toString()} tint="ink" />
          {/* Earnings carries the longest label and the longest value, so on a
              phone it takes the whole row instead of being elided to "LIF… T…". */}
          <StatTile icon={<TrendingUp className="size-4" />} label="Lifetime earnings" value={`TTD ${totals.earnings.toLocaleString()}`} tint="coral" className="col-span-2 sm:col-span-1" />
        </div>

        {/* Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center gap-3 pb-4 border-b border-border">
          <div className="inline-flex p-1 rounded-xl bg-muted text-xs font-semibold">
            {([
              { id: 'all', label: 'All' },
              { id: 'group', label: 'Group' },
              { id: '1on1', label: '1-on-1' },
            ] as { id: KindFilter; label: string }[]).map((f) => (
              <button key={f.id} onClick={() => setKind(f.id)}
                className={cn('px-3 py-1.5 rounded-lg transition', kind === f.id ? 'bg-background text-ink shadow-sm' : 'text-muted-foreground hover:text-ink')}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="ml-auto relative w-full md:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title or subject"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-brand" />
          </div>
        </div>

        {/* Grid */}
        {visibleLessons.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-border bg-card/50 p-12 text-center">
            <div className="mx-auto size-12 rounded-2xl bg-brand/10 text-brand grid place-items-center mb-4">
              <BookOpen className="size-5" />
            </div>
            <h2 className="font-bold text-ink">No classes match</h2>
            <p className="text-sm text-muted-foreground mt-1">Try a different filter — or create a new class.</p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {visibleLessons.map((l) => (
              <LessonCard key={l.id} l={l}
                onToggleVisibility={() => toggleVisibility(l.id)}
                onDelete={() => { setPendingDelete(l); setDeleteConfirmName(''); }}
              />
            ))}
          </div>
        )}
        </>
      )}

      {/* Delete confirm dialog */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-card rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-bold text-ink">Delete this class?</h2>
            <p className="text-sm text-muted-foreground">
              This will permanently archive <strong>"{pendingDelete.title}"</strong> including all sessions, stream posts and roster history. Type the class name to confirm.
            </p>
            <input
              value={deleteConfirmName}
              onChange={(e) => setDeleteConfirmName(e.target.value)}
              placeholder={pendingDelete.title}
              className="w-full px-3 py-2 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            {deleteError ? <p role="alert" className="text-sm font-semibold text-rose-600">{deleteError}</p> : null}
            <div className="flex gap-3 justify-end">
              <button onClick={() => { setPendingDelete(null); setDeleteConfirmName(''); setDeleteError(''); }}
                className="px-4 py-2 rounded-lg border border-border text-sm font-semibold hover:bg-muted transition">
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleteConfirmName !== pendingDelete.title || deleting}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed transition">
                {deleting ? 'Deleting…' : 'Delete class'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatTile({ icon, label, value, tint, className }: { icon: React.ReactNode; label: string; value: string; tint: 'brand' | 'ink' | 'coral'; className?: string }) {
  const tints = {
    brand: 'bg-brand/10 text-brand',
    ink: 'bg-ink/5 text-ink',
    coral: 'bg-rose-50 text-rose-600',
  } as const;
  return (
    <div className={cn('rounded-2xl border border-border bg-card p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3', className)}>
      <div className={cn('size-8 sm:size-9 rounded-xl grid place-items-center shrink-0', tints[tint])}>{icon}</div>
      {/* The label wraps rather than truncates — half a word is worse than two
          lines — and the value never wraps, because it is a money figure. */}
      <div className="min-w-0">
        <div className="text-[10px] sm:text-[11px] uppercase tracking-wider font-bold text-muted-foreground leading-tight">{label}</div>
        <div className="mt-0.5 text-base sm:text-lg font-bold text-ink tabular-nums truncate">{value}</div>
      </div>
    </div>
  );
}

function LessonCard({
  l, onToggleVisibility, onDelete,
}: {
  l: Lesson;
  onToggleVisibility: () => void;
  onDelete: () => void;
}) {
  const m = LESSON_KIND_META[l.kind] ?? LESSON_KIND_META['group-recurring'];
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isPublic = l.visibility === 'public';

  const next = l.nextSessionDate ? new Date(l.nextSessionDate) : null;
  const upcoming = next && next > new Date();

  useEffect(() => {
    if (!menuOpen) return;
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [menuOpen]);

  return (
    <div className="group relative rounded-2xl bg-card border border-border overflow-hidden hover:shadow-lg hover:-translate-y-0.5 hover:border-brand/30 transition-all flex flex-col">
      {/* Banner */}
      <Link href={`/tutor/classes/${l.id}`} className="block">
        <div className={cn('relative h-28', !l.coverImage && 'bg-gradient-to-br', !l.coverImage && l.thumbnailGradient)}
          style={l.coverImage ? { backgroundImage: `url(${l.coverImage})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}>
          {l.coverImage ? (
            <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-black/10" />
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.25),transparent_60%)]" />
          )}
          {!l.coverImage && <BookOpen className="absolute bottom-3 left-4 size-7 text-white/85" />}
          <span className={cn(
            'absolute top-3 right-3 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full backdrop-blur-sm',
            isPublic ? 'bg-white/90 text-ink' : 'bg-ink/80 text-white',
          )}>
            {isPublic ? <Globe className="size-3" /> : <Lock className="size-3" />}
            {isPublic ? 'Public' : 'Private'}
          </span>
        </div>
      </Link>

      {/* Body */}
      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-start gap-2 mb-1 flex-wrap">
          <span className="text-[10px] uppercase tracking-wider font-bold text-brand bg-brand/10 px-1.5 py-0.5 rounded">{l.subject}</span>
          <span className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">{formatLevel(l.level)}</span>
          <span className={cn('text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded', m.chip)}>{m.short}</span>
        </div>
        <h3 className="font-bold text-ink leading-tight truncate">{l.title}</h3>

        {/* Stat strip */}
        <div className="mt-4 grid grid-cols-2 divide-x divide-border rounded-xl border border-border overflow-hidden text-center bg-background">
          <Stat label="Members" value={`${l.enrolled}/${l.capacity || '∞'}`} />
          <Stat label="Next" value={upcoming ? next!.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'} tint={upcoming ? 'brand' : undefined} />
        </div>

        {/* Price + Earnings */}
        <div className="mt-3 rounded-xl bg-brand/5 px-3 py-2 flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wider text-brand font-bold inline-flex items-center gap-1.5">
            <TrendingUp className="size-3" /> Earnings
          </span>
          <div className="flex items-center gap-3">
            {l.pricePerSession != null && l.pricePerSession > 0 ? (
              <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                TT${l.pricePerSession}/mo
              </span>
            ) : (
              <span className="text-xs font-medium text-amber-600">Free</span>
            )}
            <span className="text-sm font-bold text-brand tabular-nums">TTD {(l.earningsTtd ?? 0).toLocaleString()}</span>
          </div>
        </div>

        {/* Footer actions */}
        <div className="mt-4 pt-3 border-t border-border flex items-center gap-2">
          <Link href={`/tutor/classes/${l.id}`}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-ink text-white text-xs font-semibold hover:bg-ink/90 transition">
            <Eye className="size-3.5" /> Open class
          </Link>
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            aria-label="Share class"
            title="Share class"
            className="inline-flex items-center justify-center size-9 rounded-lg border border-border bg-background text-muted-foreground hover:text-ink hover:border-ink transition">
            <Share2 className="size-4" />
          </button>
          <div ref={menuRef} className="relative">
            <button
              aria-label="More options"
              onClick={() => setMenuOpen((o) => !o)}
              className="inline-flex items-center justify-center size-9 rounded-lg border border-border bg-background text-muted-foreground hover:text-ink hover:border-ink transition">
              <MoreVertical className="size-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 bottom-full mb-1 w-52 bg-card border border-border rounded-xl shadow-lg z-20 py-1 text-sm">
                {/* Carries ?tab=settings now that the gear button, which was
                    the only direct route to that tab, has become Share. */}
                <Link href={`/tutor/classes/${l.id}?tab=settings`}
                  className="flex items-center gap-2 px-3 py-2 hover:bg-muted text-ink transition">
                  <SettingsIcon className="size-4 text-muted-foreground" /> Open settings
                </Link>
                <Link href={`/tutor/classes/${l.id}?tab=sessions`}
                  className="flex items-center gap-2 px-3 py-2 hover:bg-muted text-ink transition">
                  <CalendarIcon className="size-4 text-muted-foreground" /> View sessions
                </Link>
                <div className="my-1 border-t border-border" />
                <button onClick={() => { setMenuOpen(false); onToggleVisibility(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted text-ink transition">
                  {isPublic ? <Lock className="size-4 text-muted-foreground" /> : <Globe className="size-4 text-muted-foreground" />}
                  Switch to {isPublic ? 'private' : 'public'}
                </button>
                <div className="my-1 border-t border-border" />
                <button onClick={() => { setMenuOpen(false); onDelete(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-rose-50 text-rose-600 transition">
                  <Trash2 className="size-4" /> Delete class
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <ShareClassModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        classId={l.id}
        title={l.title}
      />
    </div>
  );
}

function Stat({ label, value, tint }: { label: string; value: string; tint?: 'brand' }) {
  return (
    <div className="py-2.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{label}</div>
      <div className={cn('text-sm font-bold tabular-nums', tint === 'brand' ? 'text-brand' : 'text-ink')}>{value}</div>
    </div>
  );
}
