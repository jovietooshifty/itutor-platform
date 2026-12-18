/**
 * Builds the card students and parents see on Explore (new UI) for one class, from a
 * raw `groups` row, so the Welcome back screen can show the tutor the real thing.
 * It mirrors the mapping in ExploreMarketplace; the card itself (LessonCard) is shared.
 */

import type { ExploreLesson } from '@/components/parent/v2/ParentExploreV2';
import { classCardColor } from '@/components/marketplace/ClassCard';
import { classLevelShort } from '@/lib/classes/classTypeLine';
import { classBreakState } from '@/lib/classes/classBreak';
import { parseScheduleData, scheduleToCompact } from '@/lib/utils/scheduleFormat';

type Row = Record<string, any>;

export function classCardFromGroup(
  g: Row,
  tutor: { id: string; name: string; avatarUrl?: string | null },
  titleOverride?: string
): ExploreLesson {
  const entries = parseScheduleData(g.schedule_data);
  const compact = scheduleToCompact(entries);
  const oneTime = g.pricing_model === 'ONE_TIME';
  const b = classBreakState(g);
  return {
    id: g.id,
    title: titleOverride ?? g.name ?? '',
    tutor: tutor.name,
    tutorAvatar: tutor.avatarUrl ?? null,
    subject: g.subject || 'General',
    level: classLevelShort(g.form_level || g.difficulty || '') ?? '',
    monthlyPrice: oneTime ? Number(g.price_per_course ?? 0) : Number(g.price_monthly ?? g.price_per_session ?? g.price_per_course ?? 0),
    coursePrice: oneTime ? Number(g.price_per_course ?? 0) : null,
    day: compact ?? g.schedule_display ?? '',
    time: '',
    coverImage: g.cover_image ?? null,
    color: classCardColor(g.subject || ''),
    classRating: null,
    classReviews: 0,
    seats: { taken: 0, total: g.max_students ?? null },
    scheduleEntries: entries,
    hasCompactSchedule: !!compact,
    classBreak: b.closedToNewStudents ? { closedToNewStudents: true, until: b.until } : null,
  };
}
