/**
 * The one plain line under a class title on every class card and class page
 * header: the level and the type, e.g. "Form 1 · Group class" or
 * "Form 1 · 1:1". Families need the level and the type; the subject is
 * usually in the title already, so it is never repeated here, and the old
 * subject / form / "Group class" badges are gone.
 *
 * - level: raw groups.form_level ("FORM_1") or an already-formatted label
 *   ("Form 1 (11–12)"); shown short ("Form 1"). Omitted when missing.
 * - capacity: max_students / seats total. Exactly 1 is a 1:1 class (the same
 *   rule as the tutor class page); anything else, or unknown, is a group class.
 */

import { formatLevelShort } from '@/lib/utils/formatLevel';

export function classTypeLabel(capacity: number | null | undefined): string {
  return Number(capacity) === 1 ? '1:1' : 'Group class';
}

export function classLevelShort(level: string | null | undefined): string | null {
  const t = (level ?? '').trim();
  if (!t || t === '—' || /^all levels$/i.test(t)) return null;
  // "Form 1 (11–12)" -> "Form 1": drop the age range a formatted label carries.
  const noAges = t.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return formatLevelShort(noAges) ?? null;
}

export function classTypeLine({ level, capacity }: { level?: string | null; capacity?: number | null }): string {
  return [classLevelShort(level), classTypeLabel(capacity)].filter(Boolean).join(' · ');
}
