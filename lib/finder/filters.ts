/**
 * The filters on the questionnaire's results screen.
 *
 * The questions ask only who, level and subjects; time, budget and format are
 * narrowed here, on the results. Nothing is filtered until someone asks: every
 * default below lets everything through.
 *
 * Pure and client-safe.
 */

import type { AvailabilityBlock } from '@/lib/matching/availability';
import { classServesDelivery, type DeliveryPref } from '@/lib/matching/delivery';
import { BUDGET_BANDS } from './wizard';

export interface ResultFilters {
  /** Empty means any time. */
  blocks: AvailabilityBlock[];
  /** A BUDGET_BANDS value. */
  budget: string;
  delivery: DeliveryPref;
}

export const NO_LIMIT = '600_plus';

export const NO_FILTERS: ResultFilters = { blocks: [], budget: NO_LIMIT, delivery: 'either' };

export type FilterKey = 'availability' | 'budget' | 'delivery';

export const FILTER_NAMES: Record<FilterKey, string> = {
  availability: 'availability',
  budget: 'budget',
  delivery: 'online or in person',
};

export function activeFilters(f: ResultFilters): FilterKey[] {
  const out: FilterKey[] = [];
  if (f.blocks.length > 0) out.push('availability');
  if (f.budget !== NO_LIMIT) out.push('budget');
  if (f.delivery !== 'either') out.push('delivery');
  return out;
}

export function withoutFilter(f: ResultFilters, key: FilterKey): ResultFilters {
  if (key === 'availability') return { ...f, blocks: NO_FILTERS.blocks };
  if (key === 'budget') return { ...f, budget: NO_FILTERS.budget };
  return { ...f, delivery: NO_FILTERS.delivery };
}

/** A class with no timetable has no blocks: it shows until a time is asked for. */
function atATimeThatWorks(blocks: AvailabilityBlock[], wanted: AvailabilityBlock[]): boolean {
  return wanted.length === 0 || blocks.some((b) => wanted.includes(b));
}

export function classPasses(
  c: { blocks: AvailabilityBlock[]; price: number | null; classFormat: string | null },
  f: ResultFilters
): boolean {
  if (!atATimeThatWorks(c.blocks, f.blocks)) return false;
  const max = BUDGET_BANDS.find((b) => b.value === f.budget)?.max ?? null;
  if (max !== null && (c.price ?? 0) > max) return false;
  return classServesDelivery(c.classFormat, f.delivery);
}

/**
 * 1:1 lessons are priced per hour and the budget is monthly, so only the time
 * applies to tutors. The screen says so.
 */
export function tutorPasses(t: { blocks: AvailabilityBlock[] }, f: ResultFilters): boolean {
  return atATimeThatWorks(t.blocks, f.blocks);
}

/**
 * When the filters leave nothing: the one filter whose removal brings back the
 * most, or null when no single removal brings anything back.
 */
export function filterToRemove<T>(
  items: T[],
  f: ResultFilters,
  passes: (item: T, f: ResultFilters) => boolean
): { key: FilterKey; count: number } | null {
  let best: { key: FilterKey; count: number } | null = null;
  for (const key of activeFilters(f)) {
    const relaxed = withoutFilter(f, key);
    const count = items.filter((i) => passes(i, relaxed)).length;
    if (count > 0 && (!best || count > best.count)) best = { key, count };
  }
  return best;
}
