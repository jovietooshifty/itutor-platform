/**
 * Builds the marketplace card for one class from a raw `groups` row, so the Welcome
 * back screen can show the tutor the card students and parents will actually see.
 * It mirrors the mapping in ExploreMarketplace; the card component itself is shared.
 */

import type { ClassCardData } from '@/components/marketplace/ClassCard';
import { classCardColor } from '@/components/marketplace/ClassCard';
import { classLevelShort } from '@/lib/classes/classTypeLine';
import { classBreakState } from '@/lib/classes/classBreak';
import { parseScheduleData, scheduleToCompact } from '@/lib/utils/scheduleFormat';

type Row = Record<string, any>;

export function classCardFromGroup(
  g: Row,
  tutor: { id: string; name: string; avatarUrl?: string | null },
  titleOverride?: string
): ClassCardData {
  const entries = parseScheduleData(g.schedule_data);
  const compact = scheduleToCompact(entries);
  const oneTime = g.pricing_model === 'ONE_TIME';
  const b = classBreakState(g);
  return {
    id: g.id,
    title: titleOverride ?? g.name ?? '',
    tutor: tutor.name,
    tutorId: tutor.id,
    tutorAvatar: tutor.avatarUrl ?? null,
    subject: g.subject || 'General',
    level: classLevelShort(g.form_level || g.difficulty || '') ?? '',
    day: compact ?? g.schedule_display ?? '',
    hasCompactSchedule: !!compact,
    scheduleEntries: entries,
    time: '',
    monthlyPrice: oneTime ? Number(g.price_per_course ?? 0) : Number(g.price_monthly ?? g.price_per_session ?? g.price_per_course ?? 0),
    coursePrice: oneTime ? Number(g.price_per_course ?? 0) : null,
    seats: { taken: 0, total: g.max_students ?? null },
    sessionLength: g.session_length_minutes ?? null,
    tutorRating: null,
    tutorReviews: 0,
    color: classCardColor(g.subject || ''),
    description: g.description ?? null,
    coverImage: g.cover_image ?? null,
    requireJoinRequests: g.require_join_requests ?? false,
    classFormat: (g.class_format ?? 'online') as 'online' | 'physical' | 'hybrid',
    classBreak: b.closedToNewStudents ? { closedToNewStudents: true, until: b.until } : null,
  };
}
