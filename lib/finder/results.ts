import type { SupplyRow } from './supply';

/** How ready a class is to take a student. 0: now. 1: no timetable yet. 2: full. */
export function readiness(row: SupplyRow): number {
  if (row.seatsRemaining !== null && row.seatsRemaining <= 0) return 2;
  return row.scheduleEntries.length === 0 ? 1 : 0;
}
