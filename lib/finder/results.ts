/**
 * What the questionnaire's results screen lists: every class and every 1:1
 * tutor for a level and a set of subjects.
 *
 * Nothing is narrowed by time, price or format here. The screen does that, when
 * asked (lib/finder/filters), so no class is hidden for something the family
 * did not choose.
 *
 * Server-only: service client, for the same reasons as lib/finder/supply.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { blockFor, classAvailabilityBlocks, type AvailabilityBlock } from '@/lib/matching/availability';
import { classServesLevel, type CanonicalLevel } from '@/lib/matching/levels';
import { subjectMatches } from '@/lib/matching/subjects';
import { timeBandsInRange } from '@/lib/utils/scheduleFormat';
import { isTutorVerified } from '@/lib/verification/isVerified';
import type { FinderMatchCardData } from '@/components/finder/v2/FinderKit';
import { toFinderCard } from './cardData';
import { loadFinderSupply, type SupplyRow } from './supply';

export interface ResultClass {
  id: string;
  card: FinderMatchCardData;
  /** Empty when the class has no timetable yet. */
  blocks: AvailabilityBlock[];
  price: number | null;
  classFormat: string | null;
}

export interface ResultTutor {
  id: string;
  name: string;
  avatarUrl: string | null;
  verified: boolean;
  /** The tutor's subjects that match what was asked for. */
  subjects: string[];
  /** The lowest hourly rate among them, in TTD. */
  priceFrom: number;
  blocks: AvailabilityBlock[];
}

/** 0: can take a student now. 1: no timetable yet. 2: full. */
export function readiness(row: SupplyRow): number {
  if (row.seatsRemaining !== null && row.seatsRemaining <= 0) return 2;
  return row.scheduleEntries.length === 0 ? 1 : 0;
}

/** The classes for this level and these subjects, joinable ones first. */
export function classesFor(
  supply: SupplyRow[],
  level: CanonicalLevel | null,
  subjects: string[]
): SupplyRow[] {
  return supply
    .filter((c) => subjectMatches(c.subject, subjects) && (!level || classServesLevel(c.formLevel, level, c.subject)))
    .sort(
      (a, b) =>
        readiness(a) - readiness(b) ||
        Number(b.tutorVerified) - Number(a.tutorVerified) ||
        (b.rating ?? 0) - (a.rating ?? 0) ||
        a.name.localeCompare(b.name)
    );
}

export async function loadResultClasses(
  service: SupabaseClient,
  level: CanonicalLevel | null,
  subjects: string[]
): Promise<ResultClass[]> {
  const supply = await loadFinderSupply(service, { includeUnscheduled: true });
  return classesFor(supply, level, subjects).map((row) => ({
    id: row.groupId,
    card: toFinderCard(row),
    blocks: classAvailabilityBlocks(row.scheduleEntries),
    price: row.monthlyPrice,
    classFormat: row.classFormat,
  }));
}

/** Which curriculum a learner's level sits in; Forms 1 to 5 are all CSEC. */
function curriculumFor(level: CanonicalLevel): string {
  if (level === 'CAPE') return 'CAPE';
  if (level === 'SEA') return 'SEA';
  return 'CSEC';
}

/**
 * Tutors who take 1:1 bookings in one of these subjects at this level.
 *
 * "Takes bookings" is the rule /api/tutors/listed-ids applies to Explore: a
 * photo, a bio, availability, a priced subject and a video connection, not
 * paused and not a developer account. A tutor listed here and missing there (or
 * the reverse) is a bug.
 */
export async function loadResultTutors(
  service: SupabaseClient,
  level: CanonicalLevel | null,
  subjects: string[]
): Promise<ResultTutor[]> {
  const { data: priced, error } = await service
    .from('tutor_subjects')
    .select('tutor_id, subject_id, price_per_hour_ttd')
    .gt('price_per_hour_ttd', 0);
  if (error) {
    console.error('[finder/results] tutor subjects read failed:', error.message);
    return [];
  }
  const rows = (priced ?? []) as Array<{ tutor_id: string; subject_id: string; price_per_hour_ttd: number | string }>;
  if (rows.length === 0) return [];

  const { data: subjectRows } = await service
    .from('subjects')
    .select('id, name, label, curriculum, level')
    .in('id', [...new Set(rows.map((r) => r.subject_id))]);
  const subjectById = new Map(
    ((subjectRows ?? []) as Array<{ id: string; name: string | null; label: string | null; curriculum: string | null; level: string | null }>).map(
      (s) => [s.id, s]
    )
  );

  const matched = new Map<string, { subjects: Set<string>; priceFrom: number }>();
  for (const r of rows) {
    const s = subjectById.get(r.subject_id);
    if (!s) continue;
    const name = s.label || s.name || '';
    if (!subjectMatches(s.name, subjects) && !subjectMatches(name, subjects)) continue;
    if (level && !String(s.curriculum || s.level || '').toUpperCase().startsWith(curriculumFor(level))) continue;
    const price = Number(r.price_per_hour_ttd);
    const entry = matched.get(r.tutor_id) ?? { subjects: new Set<string>(), priceFrom: price };
    entry.subjects.add(name);
    entry.priceFrom = Math.min(entry.priceFrom, price);
    matched.set(r.tutor_id, entry);
  }
  const ids = [...matched.keys()];
  if (ids.length === 0) return [];

  const [{ data: rules }, { data: video }, { data: profiles }] = await Promise.all([
    service.from('tutor_availability_rules').select('tutor_id, day_of_week, start_time, end_time, is_active').in('tutor_id', ids),
    service.from('tutor_video_provider_connections').select('tutor_id').in('tutor_id', ids),
    service
      .from('profiles')
      .select('id, full_name, display_name, avatar_url, bio, tutor_verification_status, is_dev_account, pause_1on1, rating_average')
      .in('id', ids),
  ]);

  const blocksByTutor = new Map<string, Set<AvailabilityBlock>>();
  const hasRule = new Set<string>();
  for (const r of (rules ?? []) as Array<{ tutor_id: string; day_of_week: number | null; start_time: string | null; end_time: string | null; is_active: boolean | null }>) {
    hasRule.add(r.tutor_id);
    if (r.is_active === false || r.day_of_week == null || !r.start_time || !r.end_time) continue;
    const set = blocksByTutor.get(r.tutor_id) ?? new Set<AvailabilityBlock>();
    for (const band of timeBandsInRange(r.start_time, r.end_time)) {
      const block = blockFor(r.day_of_week, band);
      if (block) set.add(block);
    }
    blocksByTutor.set(r.tutor_id, set);
  }
  const hasVideo = new Set(((video ?? []) as Array<{ tutor_id: string }>).map((v) => v.tutor_id));

  const listed = ((profiles ?? []) as Array<{
    id: string;
    full_name: string | null;
    display_name: string | null;
    avatar_url: string | null;
    bio: string | null;
    tutor_verification_status: string | null;
    is_dev_account: boolean | null;
    pause_1on1: boolean | null;
    rating_average: number | string | null;
  }>).filter(
    (p) => p.avatar_url && p.bio?.trim() && !p.is_dev_account && !p.pause_1on1 && hasRule.has(p.id) && hasVideo.has(p.id)
  );

  return listed
    .sort(
      (a, b) =>
        Number(isTutorVerified(b.tutor_verification_status)) - Number(isTutorVerified(a.tutor_verification_status)) ||
        Number(b.rating_average ?? 0) - Number(a.rating_average ?? 0)
    )
    .map((p) => ({
      id: p.id,
      name: p.display_name || p.full_name || 'iTutor tutor',
      avatarUrl: p.avatar_url,
      verified: isTutorVerified(p.tutor_verification_status),
      subjects: [...matched.get(p.id)!.subjects].sort(),
      priceFrom: matched.get(p.id)!.priceFrom,
      blocks: [...(blocksByTutor.get(p.id) ?? [])],
    }));
}
