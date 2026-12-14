'use client';

/**
 * Student Ratings, new UI — PROVISIONAL: no Figma frame exists for this
 * screen. Built from the system's parts (page title, Segmented, cards, Tag,
 * Button, the shared bottom Sheet) to match Notifications and Credits.
 *
 * Two halves:
 *  - "To rate": tutors the student has had an ended, non-cancelled 1:1
 *    session with and never rated, and classes they are enrolled in and have
 *    not reviewed. A class is rateable once they have joined a session.
 *  - "Your ratings": what they have left, with Edit.
 *
 * DATA: GET /api/student/ratings (own rows only). Writes go through the
 * existing create routes — POST /api/feedback/student (1:1, one score) and
 * POST /api/groups/[groupId]/reviews (class, three category scores whose
 * rounded average is the overall) — and edits through
 * PATCH /api/student/ratings/{session|group}/[id].
 *
 * Wide screens (PROVISIONAL): cards in two columns from lg.
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChalkboardTeacher, ChatCircleText, Star, UsersThree } from '@phosphor-icons/react';
import { Button, Segmented, Tag } from '@/components/ui';
import { RatingSheet } from '@/components/ratings/v2/RatingSheet';
import { relativeTime } from '@/lib/utils/relativeTime';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { nonStudentRedirect } from '@/lib/routing/nonStudentRedirect';
import { CATEGORIES, ClassRatingFlow, Stars, StarPicker } from '@/components/ratings/v2/ClassRating';

type Person = { id: string; name: string; avatar: string | null };

type SessionToRate = { kind: 'session'; tutor: Person; sessionId: string; lastAt: string; sessionCount: number };
type ClassToRate = { kind: 'group'; groupId: string; className: string; tutor: Person; opensAt: string | null; needsFirstSession?: boolean };
type SessionRated = {
  kind: 'session';
  id: string;
  tutor: Person;
  stars: number;
  comment: string | null;
  createdAt: string;
  tutorReply: string | null;
  systemIssued: boolean;
  removed: boolean;
  sessionCount: number;
  canEdit: boolean;
};
type ClassRated = {
  kind: 'group';
  id: string;
  groupId: string;
  className: string;
  tutor: Person;
  rating: number;
  patience: number | null;
  explanation: number | null;
  classMaterial: number | null;
  comment: string | null;
  createdAt: string;
  updatedAt: string | null;
  tutorReply: string | null;
  canEdit: boolean;
};
type Data = {
  toRate: { sessions: SessionToRate[]; classes: ClassToRate[] };
  rated: { sessions: SessionRated[]; classes: ClassRated[] };
};

/** What the sheet is open on. */
type Target =
  | { mode: 'create'; item: SessionToRate }
  | { mode: 'create'; item: ClassToRate }
  | { mode: 'edit'; item: SessionRated }
  | { mode: 'edit'; item: ClassRated };

const TZ = 'America/Port_of_Spain';
const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(iso));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

function Avatar({ person }: { person: Person }) {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-ds-sm bg-ink font-display text-[16px] font-black text-brand">
      {person.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.avatar} alt="" className="size-12 object-cover" />
      ) : (
        initials(person.name) || '?'
      )}
    </span>
  );
}

function KindTag({ kind }: { kind: 'session' | 'group' }) {
  return <Tag tone={kind === 'group' ? 'warning' : 'outline'}>{kind === 'group' ? 'Class' : '1:1'}</Tag>;
}

const card = 'flex min-w-0 flex-col gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card';

export default function StudentRatingsV2() {
  const router = useRouter();
  const { profile, loading } = useProfile();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<'rate' | 'rated' | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!profile || profile.role !== 'student') router.push(nonStudentRedirect(profile));
  }, [profile, loading, router]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/student/ratings', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.data) throw new Error(json?.error ?? 'load failed');
      setData(json.data as Data);
      setError(false);
    } catch {
      setError(true);
      setData((prev) => prev ?? { toRate: { sessions: [], classes: [] }, rated: { sessions: [], classes: [] } });
    }
  }, []);

  useEffect(() => {
    if (profile?.id && profile.role === 'student') void load();
  }, [profile?.id, profile?.role, load]);

  const toRate: Array<SessionToRate | ClassToRate> = data
    ? [
        ...data.toRate.sessions,
        // Classes open for review first; ones waiting on a first session after.
        ...data.toRate.classes.filter((c) => !c.needsFirstSession),
        ...data.toRate.classes.filter((c) => c.needsFirstSession),
      ]
    : [];
  const rated: Array<SessionRated | ClassRated> = data
    ? [...data.rated.sessions, ...data.rated.classes].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    : [];
  const openCount = toRate.filter((t) => t.kind === 'session' || !t.needsFirstSession).length;

  // Land on whichever half has something to do.
  const current = tab ?? (data && openCount === 0 && rated.length > 0 ? 'rated' : 'rate');

  const title = <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Ratings</h1>;

  if (!data) {
    return (
      <div className="flex flex-col gap-ds-4" aria-busy>
        {title}
        <div className="h-[52px] animate-pulse rounded-ds-card bg-surface-sunken lg:max-w-[420px]" />
        <div className="grid gap-ds-3 lg:grid-cols-2">
          <div className="h-[132px] animate-pulse rounded-ds-card bg-surface-sunken" />
          <div className="h-[132px] animate-pulse rounded-ds-card bg-surface-sunken" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-ds-4">
      <div className="flex flex-col gap-ds-1">
        {title}
        <p className="m-0 font-body text-[15px] text-ink-muted">
          Your ratings help other students choose, and help your tutors get better.
        </p>
      </div>

      <div className="lg:max-w-[420px]">
        <Segmented
          label="Ratings"
          options={[
            { id: 'rate', label: openCount > 0 ? `To rate · ${openCount}` : 'To rate' },
            { id: 'rated', label: rated.length > 0 ? `Your ratings · ${rated.length}` : 'Your ratings' },
          ]}
          value={current}
          onChange={setTab}
        />
      </div>

      {error ? (
        <p role="alert" className="m-0 rounded-ds-card bg-danger-soft bw-hair border-danger p-ds-4 font-body text-[15px] font-bold text-ink">
          We couldn&apos;t load your ratings. Try again in a moment.
        </p>
      ) : null}
      {flash ? (
        <p role="status" className="m-0 rounded-ds-card bg-brand bw-hair border-ink p-ds-4 font-body text-[15px] font-extrabold text-ink">
          {flash}
        </p>
      ) : null}

      {current === 'rate' ? (
        toRate.length === 0 ? (
          <Empty
            title="Nobody to rate right now"
            body="After a 1:1 session ends, or after your first class in a group, your tutor shows up here."
          />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-ds-3 lg:grid-cols-2">
            {toRate.map((t) => (
              <ToRateCard
                key={t.kind === 'session' ? `s-${t.tutor.id}` : `g-${t.groupId}`}
                item={t}
                onRate={() => setTarget({ mode: 'create', item: t } as Target)}
              />
            ))}
          </div>
        )
      ) : rated.length === 0 ? (
        <Empty title="No ratings yet" body="Ratings you leave for your tutors and classes show up here, and you can change them any time." />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-ds-3 lg:grid-cols-2">
          {rated.map((r) => (
            <RatedCard key={`${r.kind}-${r.id}`} item={r} onEdit={() => setTarget({ mode: 'edit', item: r } as Target)} />
          ))}
        </div>
      )}

      {target ? (
        <RateSheet
          key={target.mode === 'edit' ? target.item.id : target.item.kind === 'session' ? target.item.tutor.id : target.item.groupId}
          target={target}
          onClose={() => setTarget(null)}
          onDone={(msg) => {
            setTarget(null);
            setFlash(msg);
            setTab('rated');
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card px-ds-4 py-ds-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-ds-sm bg-surface-sunken text-ink">
        <Star size={24} aria-hidden />
      </span>
      <p className="m-0 font-display text-[18px] font-extrabold text-ink">{title}</p>
      <p className="m-0 max-w-[40ch] font-body text-[14px] text-ink-muted">{body}</p>
    </div>
  );
}

function ToRateCard({ item, onRate }: { item: SessionToRate | ClassToRate; onRate: () => void }) {
  const locked = item.kind === 'group' && Boolean(item.needsFirstSession);
  return (
    <article className={card}>
      <div className="flex min-w-0 items-start gap-ds-3">
        <Avatar person={item.tutor} />
        <div className="flex min-w-0 flex-1 flex-col gap-ds-1">
          <div className="flex min-w-0 items-center gap-ds-2">
            <span className="min-w-0 truncate font-body text-[16px] font-extrabold text-ink">
              {item.kind === 'group' ? item.className : item.tutor.name}
            </span>
            <KindTag kind={item.kind} />
          </div>
          <span className="flex min-w-0 items-center gap-ds-1 font-body text-[14px] text-ink-muted">
            {item.kind === 'group' ? (
              <>
                <UsersThree size={16} weight="bold" className="shrink-0" aria-hidden />
                <span className="truncate">with {item.tutor.name}</span>
              </>
            ) : (
              <>
                <ChalkboardTeacher size={16} weight="bold" className="shrink-0" aria-hidden />
                <span className="truncate">
                  {plural(item.sessionCount, 'session')} · last {fmtDate(item.lastAt)}
                </span>
              </>
            )}
          </span>
        </div>
      </div>
      {locked ? (
        <p className="m-0 rounded-ds-sm bg-surface-sunken px-ds-3 py-ds-2 font-body text-[14px] font-bold text-ink">
          You can rate this class after your first session.
        </p>
      ) : (
        <Button variant="primary" size="md" block="always" onClick={onRate}>
          {item.kind === 'group' ? 'Review class' : 'Rate tutor'}
        </Button>
      )}
    </article>
  );
}

function RatedCard({ item, onEdit }: { item: SessionRated | ClassRated; onEdit: () => void }) {
  const score = item.kind === 'group' ? item.rating : item.stars;
  const removed = item.kind === 'session' && item.removed;
  const system = item.kind === 'session' && item.systemIssued;
  return (
    <article className={cn(card, removed && 'opacity-70')}>
      <div className="flex min-w-0 items-start gap-ds-3">
        <Avatar person={item.tutor} />
        <div className="flex min-w-0 flex-1 flex-col gap-ds-1">
          <div className="flex min-w-0 items-center gap-ds-2">
            <span className="min-w-0 truncate font-body text-[16px] font-extrabold text-ink">
              {item.kind === 'group' ? item.className : item.tutor.name}
            </span>
            <KindTag kind={item.kind} />
          </div>
          {item.kind === 'group' ? (
            <span className="truncate font-body text-[14px] text-ink-muted">with {item.tutor.name}</span>
          ) : null}
          <span className="flex flex-wrap items-center gap-x-ds-2 gap-y-ds-1">
            <Stars value={score} />
            <time dateTime={item.createdAt} className="font-body text-[13px] text-ink-muted">{relativeTime(item.createdAt)}</time>
          </span>
        </div>
      </div>

      {item.kind === 'group' && item.patience != null && item.explanation != null && item.classMaterial != null ? (
        <dl className="m-0 grid grid-cols-3 gap-ds-2">
          {CATEGORIES.map((c) => (
            <div key={c.key} className="flex min-w-0 flex-col gap-[2px] rounded-ds-sm bg-surface-sunken px-ds-2 py-ds-2">
              <dt className="truncate font-body text-[12px] font-extrabold uppercase tracking-[0.6px] text-ink-muted">{c.label}</dt>
              <dd className="m-0 font-display text-[18px] font-black tabular-nums text-ink">{item[c.key]}/5</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {item.comment ? <p className="m-0 whitespace-pre-line break-words font-body text-[15px] text-ink">{item.comment}</p> : null}

      {item.tutorReply ? (
        <div className="flex flex-col gap-ds-1 rounded-ds-sm bw-hair border-line-soft bg-surface-page p-ds-3">
          <span className="flex items-center gap-ds-1 font-body text-[12px] font-extrabold uppercase tracking-[1.2px] text-ink-muted">
            <ChatCircleText size={14} weight="bold" aria-hidden /> {item.tutor.name.split(' ')[0]} replied
          </span>
          <p className="m-0 whitespace-pre-line break-words font-body text-[14px] text-ink">{item.tutorReply}</p>
        </div>
      ) : null}

      {removed ? (
        <div className="flex flex-wrap items-center gap-ds-2">
          <Tag tone="danger">Removed</Tag>
          <span className="font-body text-[14px] text-ink-muted">A moderator removed this rating.</span>
        </div>
      ) : system ? (
        <div className="flex flex-wrap items-center gap-ds-2">
          <Tag tone="dark">Set by iTutor</Tag>
          <span className="font-body text-[14px] text-ink-muted">Added automatically after a missed session.</span>
        </div>
      ) : item.canEdit ? (
        <Button variant="outline" size="sm" block="always" onClick={onEdit}>
          Edit rating
        </Button>
      ) : (
        <span className="font-body text-[14px] text-ink-muted">
          {item.kind === 'group' ? 'You can edit this while you are in the class.' : 'This rating can no longer be edited.'}
        </span>
      )}
    </article>
  );
}

function RateSheet({ target, onClose, onDone }: { target: Target; onClose: () => void; onDone: (msg: string) => void }) {
  const { mode, item } = target;
  const editing = mode === 'edit';
  const title = editing ? 'Edit your rating' : item.kind === 'group' ? 'Review this class' : `Rate ${item.tutor.name.split(' ')[0]}`;

  return (
    <RatingSheet open onClose={onClose} title={title}>
      <div className="flex min-w-0 items-center gap-ds-3">
        <Avatar person={item.tutor} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-body text-[16px] font-extrabold text-ink">{item.kind === 'group' ? item.className : item.tutor.name}</span>
          <span className="truncate font-body text-[14px] text-ink-muted">
            {item.kind === 'group' ? `with ${item.tutor.name}` : '1:1 sessions'}
          </span>
        </div>
      </div>
      {item.kind === 'group' ? (
        // The stepped flow: one category at a time, then the comment (ST15).
        <ClassRatingFlow
          groupId={item.groupId}
          tutorFirstName={item.tutor.name.split(' ')[0]}
          existing={
            editing
              ? {
                  id: (item as ClassRated).id,
                  patience: (item as ClassRated).patience,
                  explanation: (item as ClassRated).explanation,
                  classMaterial: (item as ClassRated).classMaterial,
                  rating: (item as ClassRated).rating,
                  comment: (item as ClassRated).comment,
                }
              : null
          }
          onDone={onDone}
          onCancel={onClose}
        />
      ) : (
        <SessionRateForm target={target as Extract<Target, { item: SessionToRate | SessionRated }>} onClose={onClose} onDone={onDone} />
      )}
    </RatingSheet>
  );
}

/** 1:1 ratings keep their single score: stars (empty for a new rating), then words. */
function SessionRateForm({
  target,
  onClose,
  onDone,
}: {
  target: { mode: 'create'; item: SessionToRate } | { mode: 'edit'; item: SessionRated };
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const editing = target.mode === 'edit';
  const [stars, setStars] = useState(target.mode === 'edit' ? target.item.stars : 0);
  const [comment, setComment] = useState(target.mode === 'edit' ? target.item.comment ?? '' : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    if (stars < 1 || busy) return;
    setBusy(true);
    setErr(null);
    const text = comment.trim();
    const [url, method, body] =
      target.mode === 'edit'
        ? [`/api/student/ratings/session/${target.item.id}`, 'PATCH', { stars, comment: text || null }]
        : ['/api/feedback/student', 'POST', { sessionId: target.item.sessionId, stars, comment: text || null }];
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? 'Something went wrong. Try again.');
      onDone(editing ? 'Rating updated.' : `Thanks — your rating for ${target.item.tutor.name} is in.`);
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-ds-3">
      <div className="flex flex-col gap-ds-1">
        <span className="font-body text-[15px] font-extrabold text-ink">How were your sessions?</span>
        <StarPicker label="Your rating" value={stars} onChange={setStars} />
      </div>
      <label className="flex flex-col gap-ds-1">
        <span className="font-body text-[15px] font-extrabold text-ink">
          Comment <span className="font-bold text-ink-muted">(optional)</span>
        </span>
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={4}
          maxLength={2000}
          placeholder="What stood out? Other students will see this."
          className="min-h-[104px] w-full resize-y rounded-ds-sm bw-hair border-border-strong bg-surface-card p-[12px] font-body text-[16px] text-ink placeholder:text-[#757575]"
        />
      </label>
      {err ? (
        <p role="alert" className="m-0 font-body text-[14px] font-bold text-danger">
          {err}
        </p>
      ) : null}
      <div className="flex gap-ds-2">
        <Button variant="outline" size="lg" className="flex-1" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" size="lg" className="flex-1" disabled={stars < 1 || busy} onClick={() => void submit()}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Submit rating'}
        </Button>
      </div>
    </div>
  );
}
