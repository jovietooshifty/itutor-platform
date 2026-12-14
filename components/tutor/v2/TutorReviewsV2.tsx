'use client';

/**
 * TutorReviewsV2 — Reviews in the new tutor UI, per the owner-approved design
 * (13 Dec 2026).
 *
 *   Reviews / subtitle
 *   Segmented: Group classes · n | 1:1 sessions · n
 *   Feature card "Your rating": score, stars, "n reviews · n replied", then
 *     (group classes only) Patience / Explanation / Class material with a
 *     yellow bar each and a "Lowest" tag on the weakest
 *   Card: 5★–1★ distribution + "Last 6 months" monthly averages
 *   Search, filter chips (All / Needs a reply / 5★…1★)
 *   Review cards, 10 at a time with Load more
 *
 * DATA: GET /api/tutor/reviews — the same endpoint the Profile menu's Reviews
 * row reads, so both screens count the same reviews (live group_reviews and
 * live 1:1 ratings; deleted ones excluded from both). Replies go through
 * /api/tutor/reviews/<kind>/<id>/reply, which handles both kinds — the old
 * /api/reviews/[id]/reply only knew group reviews, so 1:1 replies failed.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Segmented, Tag } from '@/components/ui';
import { useProfile } from '@/lib/hooks/useProfile';
import { AST_TIME_ZONE } from '@/lib/utils/scheduleFormat';
import { cn } from '@/lib/utils';

type Categories = { patience: number; explanation: number; material: number };

type Review = {
  id: string;
  kind: 'group' | '1on1';
  stars: number;
  comment: string | null;
  createdAt: string;
  name: string;
  avatar: string | null;
  /** Class name for a group review; "1:1 session" otherwise. */
  about: string | null;
  reply: string | null;
  repliedAt: string | null;
  categories: Categories | null;
};

type Kind = 'group' | '1on1';
type Filter = 'all' | 'unreplied' | '5' | '4' | '3' | '2' | '1';

const PAGE = 10;

const CATEGORY_ROWS: { key: keyof Categories; label: string; hint: string }[] = [
  { key: 'patience', label: 'Patience', hint: 'Stays calm and takes time when a student is stuck.' },
  { key: 'explanation', label: 'Explanation', hint: 'Makes hard ideas clear and easy to follow.' },
  { key: 'material', label: 'Class material', hint: 'Notes, slides and practice that actually help.' },
];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || '?';

const DAY_MS = 86_400_000;

/** "Today", "1 day ago" … "6 days ago", then "12 Nov 2026". */
function whenLabel(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: AST_TIME_ZONE });
}

function Stars({ value, size = 16, dark, className }: { value: number; size?: number; dark?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 gap-[2px]', className)} role="img" aria-label={`${value.toFixed(1).replace(/\.0$/, '')} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((s) => (
        <svg key={s} width={size} height={size} viewBox="0 0 20 20" aria-hidden>
          <path
            d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.8l-5.2 2.8 1-5.8L1.5 7.7l5.9-.9z"
            // Hex, not ink/15: /opacity on a var() colour token renders nothing.
            className={value >= s - 0.25 ? 'fill-accent-yellow' : dark ? 'fill-[#3a4d42]' : 'fill-[#d5dbd1]'}
          />
        </svg>
      ))}
    </span>
  );
}

export default function TutorReviewsV2() {
  const router = useRouter();
  const { profile, loading } = useProfile();
  const [kind, setKind] = useState<Kind>('group');
  const [oneOnOne, setOneOnOne] = useState<Review[] | null>(null);
  const [group, setGroup] = useState<Review[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    if (!loading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [loading, profile, router]);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch('/api/tutor/reviews', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFailed(true);
        return;
      }
      const grp = (json.group ?? []) as Review[];
      const one = (json.oneOnOne ?? []) as Review[];
      setGroup(grp);
      setOneOnOne(one);
      // Open on whichever side actually has reviews.
      if (grp.length === 0 && one.length > 0) setKind('1on1');
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!profile?.id) return;
    void load();
  }, [profile?.id, load]);

  const all = useMemo(() => (kind === 'group' ? group : oneOnOne) ?? [], [kind, group, oneOnOne]);
  const loaded = group !== null && oneOnOne !== null;

  const stats = useMemo(() => {
    const total = all.length;
    const avg = total ? all.reduce((s, r) => s + r.stars, 0) / total : 0;
    const dist = [5, 4, 3, 2, 1].map((star) => {
      const count = all.filter((r) => r.stars === star).length;
      return { star, count, pct: total ? (count / total) * 100 : 0 };
    });
    const replied = all.filter((r) => r.reply).length;

    // Category averages, from the reviews that carry all three scores.
    const withCats = all.filter((r) => r.categories);
    const cats = withCats.length
      ? CATEGORY_ROWS.map((c) => ({
          ...c,
          value: withCats.reduce((s, r) => s + (r.categories as Categories)[c.key], 0) / withCats.length,
        }))
      : null;
    const lowest = cats ? cats.reduce((lo, c) => (c.value < lo.value ? c : lo), cats[0]) : null;
    // A "lowest" tag only means something when one category stands alone at the
    // bottom: no tag when two or more tie (compared as shown, to one decimal).
    const lowestKey = cats && lowest && cats.filter((c) => c.value.toFixed(1) === lowest.value.toFixed(1)).length === 1 && cats.length > 1 ? lowest.key : null;

    // Real monthly averages for the last six calendar months (AST).
    const key = (d: Date) => d.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', timeZone: AST_TIME_ZONE });
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 15);
      const inMonth = all.filter((r) => key(new Date(r.createdAt)) === key(d));
      return {
        label: d.toLocaleDateString('en-GB', { month: 'short' }),
        count: inMonth.length,
        avg: inMonth.length ? inMonth.reduce((s, r) => s + r.stars, 0) / inMonth.length : null,
      };
    });
    return { total, avg, dist, replied, months, cats, lowestKey, withCats: withCats.length };
  }, [all]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (filter === 'unreplied' && r.reply) return false;
      if (filter !== 'all' && filter !== 'unreplied' && r.stars !== Number(filter)) return false;
      if (q && !(r.comment?.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.about?.toLowerCase().includes(q)))
        return false;
      return true;
    });
  }, [all, filter, search]);

  // A new filter, search or tab starts from the top of the list again.
  useEffect(() => setLimit(PAGE), [kind, filter, search]);

  const setReply = (id: string, reply: string | null, repliedAt: string | null) => {
    const patch = (rs: Review[] | null) => rs?.map((r) => (r.id === id ? { ...r, reply, repliedAt } : r)) ?? rs;
    if (kind === 'group') setGroup(patch);
    else setOneOnOne(patch);
  };

  const unreplied = all.filter((r) => !r.reply).length;
  const filters: { id: Filter; label: string; count?: number }[] = [
    { id: 'all', label: 'All' },
    { id: 'unreplied', label: 'Needs a reply', count: unreplied },
    { id: '5', label: '5★' },
    { id: '4', label: '4★' },
    { id: '3', label: '3★' },
    { id: '2', label: '2★' },
    { id: '1', label: '1★' },
  ];

  return (
    <div className="flex flex-col gap-ds-4">
      <header className="flex flex-col gap-ds-1">
        <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Reviews</h1>
        <p className="m-0 text-[15px] text-ink-muted">What students say about your classes and sessions. Replies are public.</p>
      </header>

      <Segmented<Kind>
        label="Review type"
        className="max-w-[420px]"
        value={kind}
        onChange={(k) => {
          setKind(k);
          setFilter('all');
          setSearch('');
        }}
        options={[
          { id: 'group', label: `Group classes${group ? ` · ${group.length}` : ''}` },
          { id: '1on1', label: `1:1 sessions${oneOnOne ? ` · ${oneOnOne.length}` : ''}` },
        ]}
      />

      {failed ? (
        <Card title="Reviews didn't load" body="Check your connection and try again.">
          <div>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </Card>
      ) : !loaded ? (
        <div aria-busy className="grid gap-ds-3 lg:grid-cols-[minmax(0,360px)_1fr]">
          <div className="h-56 animate-pulse rounded-ds-card bg-surface-sunken" />
          <div className="h-56 animate-pulse rounded-ds-card bg-surface-sunken" />
        </div>
      ) : stats.total === 0 ? (
        <Card
          title="No reviews yet"
          body={
            kind === 'group'
              ? 'Students can review a class after attending it. Your Patience, Explanation and Class material scores will show up here.'
              : 'Students can rate a 1:1 session after it ends. Their stars and comments will show up here.'
          }
        />
      ) : (
        <>
          <section className="grid gap-ds-3 lg:grid-cols-[minmax(0,360px)_1fr] lg:items-start lg:gap-ds-4">
            {/* Your rating */}
            <Card tone="feature" eyebrow="Your rating" className="gap-ds-3">
              <div className="flex flex-col gap-ds-2">
                <span className="font-display text-[56px] font-extrabold leading-none tabular-nums text-on-ink">{stats.avg.toFixed(1)}</span>
                <Stars value={stats.avg} size={20} dark />
                <span className="text-[14px] font-bold text-on-ink-muted">
                  {stats.total} review{stats.total === 1 ? '' : 's'} · {stats.replied} replied
                </span>
              </div>

              {kind === '1on1' ? (
                <p className="m-0 bw-t-hair border-ink-raised pt-ds-3 text-[13px] leading-[18px] text-on-ink-muted">
                  1:1 sessions are rated with stars only, so there is no category breakdown.
                </p>
              ) : stats.cats ? (
                <div className="flex flex-col gap-ds-3 bw-t-hair border-ink-raised pt-ds-3">
                  {stats.cats.map((c) => (
                    <div key={c.key} className="flex flex-col gap-[6px]">
                      <div className="flex items-center gap-ds-2">
                        <span className="text-[15px] font-extrabold text-on-ink">{c.label}</span>
                        {stats.lowestKey === c.key ? <Tag tone="warning">Lowest</Tag> : null}
                        <span className="ml-auto text-[15px] font-extrabold tabular-nums text-on-ink">{c.value.toFixed(1)}</span>
                      </div>
                      <span className="block h-[10px] overflow-hidden rounded-full bg-ink-raised">
                        <span className="block h-full rounded-full bg-accent-yellow" style={{ width: `${(c.value / 5) * 100}%` }} />
                      </span>
                      <span className="text-[13px] leading-[18px] text-on-ink-muted">{c.hint}</span>
                    </div>
                  ))}
                  <p className="m-0 text-[12px] leading-[16px] text-on-ink-muted">
                    Each student&apos;s overall score is their three ratings, averaged and rounded.
                  </p>
                  {stats.withCats < stats.total ? (
                    <p className="m-0 text-[12px] leading-[16px] text-on-ink-muted">
                      Category scores come from {stats.withCats} of your {stats.total} reviews. {stats.total - stats.withCats} older review
                      {stats.total - stats.withCats === 1 ? ' has' : 's have'} an overall score only.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="m-0 bw-t-hair border-ink-raised pt-ds-3 text-[13px] leading-[18px] text-on-ink-muted">
                  Your reviews so far have an overall score only. Patience, Explanation and Class material scores will show up as new reviews come in.
                </p>
              )}
            </Card>

            {/* Distribution + trend */}
            <Card className="grid gap-ds-5 sm:grid-cols-2">
              <div className="flex flex-col gap-ds-2">
                <span className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">Distribution</span>
                {stats.dist.map((d) => (
                  <button
                    key={d.star}
                    type="button"
                    onClick={() => setFilter(String(d.star) as Filter)}
                    className="flex min-h-[28px] items-center gap-ds-2 border-0 bg-transparent p-0 text-left font-body cursor-pointer"
                    aria-label={`Show ${d.star}-star reviews (${d.count})`}
                  >
                    <span className="w-8 text-[13px] font-extrabold tabular-nums text-ink">{d.star}★</span>
                    <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-sunken">
                      <span className="block h-full rounded-full bg-accent-yellow" style={{ width: `${d.pct}%` }} />
                    </span>
                    <span className="w-6 text-right text-[13px] font-extrabold tabular-nums text-ink">{d.count}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-col gap-ds-2">
                <span className="text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">Last 6 months</span>
                <div className="flex h-28 items-end gap-ds-2">
                  {stats.months.map((m) => (
                    <div key={m.label} className="flex h-full flex-1 flex-col items-center justify-end gap-[4px]">
                      <span className="text-[11px] font-extrabold tabular-nums text-ink">{m.avg != null ? m.avg.toFixed(1) : ''}</span>
                      <span
                        className={cn('w-full rounded-t-ds-xs', m.avg != null ? 'bg-brand' : 'bg-surface-sunken')}
                        style={{ height: m.avg != null ? `${Math.max(8, (m.avg / 5) * 80)}%` : '6%' }}
                        title={m.count ? `${m.count} review${m.count === 1 ? '' : 's'}` : 'No reviews'}
                      />
                      <span className="text-[11px] font-bold text-ink-muted">{m.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </section>

          {/* Search + filter chips */}
          <div className="flex flex-col gap-ds-2">
            <label className="relative block">
              <span className="sr-only">Search reviews</span>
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
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by student, class or words"
                className="h-11 w-full rounded-ds-btn bw-hair border-border bg-surface-card pl-10 pr-ds-3 font-body text-[16px] text-ink outline-none focus:border-ink"
              />
            </label>
            <div role="tablist" aria-label="Filter reviews" className="-mx-ds-1 flex gap-ds-2 overflow-x-auto px-ds-1 pb-[2px]">
              {filters.map((f) => {
                const on = f.id === filter;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      'ds-press inline-flex min-h-[40px] shrink-0 items-center gap-[6px] whitespace-nowrap rounded-full bw-hair px-ds-3 font-body text-[13px] font-extrabold cursor-pointer',
                      on ? 'border-ink bg-ink text-on-ink' : 'border-border bg-surface-card text-ink'
                    )}
                  >
                    {f.label}
                    {f.count ? <span className={cn('tabular-nums', on ? 'text-brand' : 'text-ink-muted')}>{f.count}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>

          {shown.length === 0 ? (
            <Card title="Nothing matches" body="Try another filter or clear the search." />
          ) : (
            <div className="flex flex-col gap-ds-3">
              {shown.slice(0, limit).map((r) => (
                <ReviewCard key={r.id} review={r} onReply={setReply} />
              ))}
              {shown.length > limit ? (
                <Button variant="outline" size="md" block onClick={() => setLimit((n) => n + PAGE)}>
                  Load more ({shown.length - limit} left)
                </Button>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ReviewCard({
  review,
  onReply,
}: {
  review: Review;
  onReply: (id: string, reply: string | null, repliedAt: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const url = `/api/tutor/reviews/${review.kind}/${review.id}/reply`;

  const open = () => {
    setText(review.reply ?? '');
    setError('');
    setEditing(true);
  };

  const save = async () => {
    const reply = text.trim();
    if (!reply || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error);
      onReply(review.id, reply, json.repliedAt ?? new Date().toISOString());
      setEditing(false);
    } catch {
      setError("Your reply didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete your public reply?')) return;
    try {
      const res = await fetch(url, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      onReply(review.id, null, null);
    } catch {
      setError("Your reply couldn't be deleted. Try again.");
    }
  };

  return (
    <Card as="article" className="gap-ds-3">
      <div className="flex items-start gap-ds-3">
        {review.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={review.avatar} alt="" className="size-11 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand font-display text-[14px] font-extrabold text-ink">
            {initials(review.name)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-ds-3 gap-y-[2px]">
            <span className="min-w-0 truncate text-[16px] font-extrabold text-ink">{review.name}</span>
            <Stars value={review.stars} />
          </div>
          <span className="block truncate text-[13px] text-ink-muted">
            {[review.about, whenLabel(review.createdAt)].filter(Boolean).join(' · ')}
          </span>
        </div>
      </div>

      {review.comment ? (
        <p className="m-0 whitespace-pre-wrap break-words text-[15px] leading-6 text-ink">{review.comment}</p>
      ) : (
        <p className="m-0 text-[14px] italic text-ink-muted">Rated without a comment.</p>
      )}

      {review.categories ? (
        <dl className="m-0 grid grid-cols-3 gap-ds-2">
          {CATEGORY_ROWS.map((c) => (
            <div key={c.key} className="flex flex-col gap-[2px] rounded-ds-sm bg-surface-sunken px-ds-2 py-ds-2">
              <dt className="truncate text-[12px] font-bold text-ink-muted">{c.label}</dt>
              <dd className="m-0 text-[15px] font-extrabold tabular-nums text-ink">{review.categories![c.key]}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {editing ? (
        <div className="flex flex-col gap-ds-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={1000}
            rows={3}
            autoFocus
            placeholder="Thank them, or answer what they raised. Everyone can see this."
            className="w-full rounded-ds-btn bw-hair border-border bg-surface-card p-ds-3 font-body text-[16px] text-ink outline-none focus:border-ink"
          />
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <span className="text-[12px] tabular-nums text-ink-muted">{text.length}/1000</span>
            <div className="flex gap-ds-2">
              <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button variant="dark" size="sm" disabled={!text.trim() || saving} onClick={save}>
                {saving ? 'Saving…' : review.reply ? 'Save reply' : 'Post reply'}
              </Button>
            </div>
          </div>
        </div>
      ) : review.reply ? (
        <div className="flex flex-col gap-ds-1 rounded-ds-sm bg-surface-sunken p-ds-3">
          <div className="flex items-center justify-between gap-ds-2">
            <span className="min-w-0 truncate text-[12px] font-extrabold uppercase tracking-[0.04em] text-ink-muted">
              Your reply{review.repliedAt ? ` · ${whenLabel(review.repliedAt)}` : ''}
            </span>
            <span className="flex shrink-0 gap-ds-1">
              <button
                type="button"
                onClick={open}
                className="min-h-[44px] border-0 bg-transparent px-ds-2 font-body text-[13px] font-extrabold text-ink underline cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={remove}
                className="min-h-[44px] border-0 bg-transparent px-ds-2 font-body text-[13px] font-extrabold text-danger underline cursor-pointer"
              >
                Delete
              </button>
            </span>
          </div>
          <p className="m-0 whitespace-pre-wrap break-words text-[14px] leading-5 text-ink">{review.reply}</p>
        </div>
      ) : (
        <div>
          <Button variant="outline" size="sm" onClick={open}>
            Reply publicly
          </Button>
        </div>
      )}

      {error ? (
        <p role="alert" className="m-0 text-[13px] font-bold text-danger">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
