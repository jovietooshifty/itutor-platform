'use client';

/**
 * Why "Pause all classes" could not pause some classes, and how to fix each.
 *
 * Replaces a single run-on result line ("11 could not be paused (name:
 * insufficient_notice, …)"). PauseAllClasses stores the outcome in
 * sessionStorage and lands here; each reason gets its own card with a plain
 * explanation, the classes it affects and the button that fixes it.
 */

import DateInput from '@/components/ui/DateInput';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button, Card, Tag } from '@/components/ui';
import TutorShell from '@/components/tutor/TutorShell';
import TutorV2Shell from '@/components/tutor/v2/TutorV2Shell';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';

type Issues = {
  failed: Array<{ id?: string; name: string; reason: string }>;
  applied: string[];
  skipped: string[];
  start: string;
  end: string;
  earliest: string;
  noticeDays: number;
};

const KEY = 'pauseAll.issues';

function day(iso: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso;
  return new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Port_of_Spain' });
}

const FIELD =
  'mt-1 block h-11 min-h-[44px] w-full min-w-0 max-w-full appearance-none rounded-ds-sm bw-hair border-border bg-surface-card px-3 text-[15px] text-ink';

function Body() {
  const router = useRouter();
  const [issues, setIssues] = useState<Issues | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(KEY);
      if (raw) {
        const j = JSON.parse(raw) as Issues;
        setIssues(j);
        setStart(j.earliest);
        setEnd(j.end > j.earliest ? j.end : '');
      }
    } catch { /* ignore */ }
    setLoaded(true);
  }, []);

  if (!loaded) return null;
  if (!issues || issues.failed.length === 0) {
    return (
      <Card title="Nothing to fix" body="Every class was paused, or this page was opened on its own.">
        <Button variant="dark" size="md" onClick={() => router.push('/tutor/classes')}>Back to classes</Button>
      </Card>
    );
  }

  const byReason = new Map<string, Issues['failed']>();
  for (const f of issues.failed) byReason.set(f.reason, [...(byReason.get(f.reason) ?? []), f]);
  const fixable = (byReason.get('insufficient_notice')?.length ?? 0) + (byReason.get('pause_end_must_be_after_start')?.length ?? 0);
  const dateError =
    start && start < issues.earliest
      ? `The earliest start is ${day(issues.earliest)}.`
      : start && end && end <= start
        ? 'The break must end after it starts.'
        : null;

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/tutor/pause-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pauseStart: new Date(`${start}T12:00:00Z`).toISOString(),
          pauseEnd: new Date(`${end}T12:00:00Z`).toISOString(),
        }),
      });
      const json = await res.json();
      if (!res.ok && res.status !== 207) {
        setError(json.error ?? 'That could not be applied.');
        return;
      }
      if (json.failed?.length) {
        const next: Issues = { ...issues, failed: json.failed, applied: [...issues.applied, ...(json.applied ?? [])], start, end };
        window.sessionStorage.setItem(KEY, JSON.stringify(next));
        setIssues(next);
        return;
      }
      window.sessionStorage.removeItem(KEY);
      router.replace('/tutor/classes');
    } catch {
      setError('That could not be applied.');
    } finally {
      setBusy(false);
    }
  };

  const reasonCard = (reason: string, rows: Issues['failed']) => {
    const copy =
      reason === 'insufficient_notice'
        ? { title: 'The break starts too soon', body: `Families need at least ${issues.noticeDays} days' notice before billing stops. You picked ${day(issues.start)}; the earliest start is ${day(issues.earliest)}.` }
        : reason === 'pause_end_must_be_after_start'
          ? { title: 'The break ends before it starts', body: 'Pick an end date after the start date.' }
          : reason === 'could_not_record_break'
            ? { title: 'The break didn’t save', body: 'Nothing was changed for these classes and nobody was told. Try again in a minute.' }
          : { title: 'This class needs a look', body: 'The break could not be applied to it. Open the class and schedule its break from Settings.' };
    return (
      <Card key={reason} className="gap-ds-3" tag={<Tag tone="warning">{rows.length} {rows.length === 1 ? 'class' : 'classes'}</Tag>} title={copy.title} body={copy.body}>
        <ul className="m-0 flex list-none flex-wrap gap-ds-2 p-0">
          {rows.map((r) => (
            <li key={r.id ?? r.name}>
              {r.id ? (
                <Link href={`/tutor/classes/${r.id}?tab=settings`} className="inline-flex min-h-[36px] items-center rounded-full bw-hair border-border bg-surface-sunken px-ds-3 text-[14px] font-bold text-ink no-underline">
                  {r.name}
                </Link>
              ) : (
                <span className="inline-flex min-h-[36px] items-center rounded-full bw-hair border-border bg-surface-sunken px-ds-3 text-[14px] font-bold text-ink">{r.name}</span>
              )}
            </li>
          ))}
        </ul>
      </Card>
    );
  };

  return (
    <div className="flex flex-col gap-ds-4">
      <div className="flex flex-col gap-ds-1">
        <Link href="/tutor/classes" className="w-fit text-[14px] font-extrabold text-ink-muted no-underline hover:text-ink">← Back to classes</Link>
        <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">
          {issues.failed.length} {issues.failed.length === 1 ? 'class needs' : 'classes need'} a fix
        </h1>
        <p className="m-0 text-[14px] text-ink-muted">
          {issues.applied.length} paused{issues.skipped.length ? ` · ${issues.skipped.length} already on a break` : ''}
        </p>
      </div>

      {[...byReason.entries()].map(([reason, rows]) => reasonCard(reason, rows))}

      {fixable > 0 && (
        <Card className="gap-ds-3" title="Fix the dates" body={`Applies to the ${fixable} ${fixable === 1 ? 'class' : 'classes'} above. Classes already on a break are left alone.`}>
          <div className="grid min-w-0 grid-cols-1 gap-ds-2 sm:grid-cols-2">
            <label className="block min-w-0 text-[13px] font-bold text-ink-muted">
              Break starts
              <DateInput type="date" value={start} min={issues.earliest} onChange={(e) => setStart(e.target.value)} className={FIELD} />
            </label>
            <label className="block min-w-0 text-[13px] font-bold text-ink-muted">
              Break ends
              <DateInput type="date" value={end} min={start || issues.earliest} onChange={(e) => setEnd(e.target.value)} className={FIELD} />
            </label>
          </div>
          {(dateError || error) && <p role="alert" className="m-0 text-[13px] font-bold text-danger">{dateError ?? error}</p>}
          <div className="flex flex-wrap gap-ds-2">
            <Button variant="dark" size="md" onClick={retry} disabled={busy || !start || !end || !!dateError}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Pause the {fixable === 1 ? 'class' : `${fixable} classes`} from {start ? day(start) : '…'}
            </Button>
            <Button variant="outline" size="md" onClick={() => { window.sessionStorage.removeItem(KEY); router.push('/tutor/classes'); }}>
              Not now
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

export default function BreakIssuesPage() {
  if (isNewUiEnabled()) {
    return (
      <TutorV2Shell title="Class breaks">
        <Body />
      </TutorV2Shell>
    );
  }
  return (
    <TutorShell>
      <Body />
    </TutorShell>
  );
}
