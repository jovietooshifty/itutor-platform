/**
 * The results for a saved run, as /student/matches and /parent/matches show
 * them. Server half: it reads what is open now for the run's level and
 * subjects and hands it to the client screen, which does the filtering.
 *
 * Read live rather than from the run's snapshot: the screen lists every match,
 * and a class that opened yesterday belongs on it.
 */

import { getServiceClient } from '@/lib/supabase/server';
import { loadResultClasses, loadResultTutors } from '@/lib/finder/results';
import { subjectsForRun } from '@/lib/finder/runSubjects';
import { asResultSheet, type FinderRole } from '@/lib/finder/links';
import { LEVEL_VALUES, type CanonicalLevel } from '@/lib/finder/wizard';
import type { FinderRequestRow } from '@/components/finder/MatchResults';
import FinderResults from './v2/FinderResults';

const asLevel = (raw: string | null | undefined): CanonicalLevel | null =>
  raw && LEVEL_VALUES.has(raw) ? (raw as CanonicalLevel) : null;

export default async function FinderResultsScreen({
  row,
  role,
  searchParams,
}: {
  row: FinderRequestRow;
  role: FinderRole;
  searchParams?: { level?: string; sheet?: string; notify?: string };
}) {
  const service = getServiceClient();
  const runLevel = asLevel(row.level);
  const level = asLevel(searchParams?.level) ?? runLevel;
  const subjects = await subjectsForRun(service, row.id, row.subject_id ?? null);

  const [classes, tutors, optedIn] = await Promise.all([
    loadResultClasses(service, level, subjects),
    loadResultTutors(service, level, subjects),
    service.from('demand_signals').select('request_id').eq('request_id', row.id).eq('notify_optin', true).limit(1),
  ]);

  return (
    <FinderResults
      role={role}
      level={level}
      runLevel={runLevel}
      subjects={subjects}
      classes={classes}
      tutors={tutors}
      requestId={row.id}
      initialSubscribed={(optedIn.data?.length ?? 0) > 0}
      notify={searchParams?.notify}
      initialSheet={asResultSheet(searchParams?.sheet)}
    />
  );
}
