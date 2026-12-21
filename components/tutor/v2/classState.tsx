/**
 * How a class's derived state reads in the new tutor UI (canvas m08 / d02).
 * Shared by Home's "Your classes" and the Classes list so both say the same
 * thing about the same class. States come from lib/tutor/classSummaries.ts.
 */

import { AST_TIME_ZONE } from '@/lib/utils/scheduleFormat';

export type ClassState = 'live' | 'full' | 'fix' | 'draft' | 'paused';

export interface ClassItem {
  id: string;
  name: string;
  subject: string | null;
  level?: string | null;
  coverImage?: string | null;
  status: string | null;
  state: ClassState;
  visibility: 'public' | 'private';
  schedule: string | null;
  nextStart: string | null;
  hasUpcoming: boolean;
  students: number;
  seats: number | null;
  price: number;
  priceUnit: 'month' | 'session' | null;
  pause: { start: string | null; end: string | null; active: boolean } | null;
  /** The last break ended on this date, within the last two weeks. */
  breakEndedAt?: string | null;
  createdAt: string;
}

export const STATE_TAG: Record<ClassState, { label: string; short: string; tone: 'brand' | 'warning' | 'outline' | 'dark' }> = {
  live: { label: 'Live · enrolling', short: 'Live · enrolling', tone: 'brand' },
  full: { label: 'Live · full', short: 'Full', tone: 'dark' },
  fix: { label: 'Live · fix schedule', short: 'Fix schedule', tone: 'warning' },
  draft: { label: 'Draft', short: 'Draft', tone: 'outline' },
  paused: { label: 'Paused', short: 'Paused', tone: 'outline' },
};

export const money = (n: number) => `TT$${n.toLocaleString('en-US', { maximumFractionDigits: n % 1 ? 2 : 0 })}`;

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: AST_TIME_ZONE });
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * One honest line about a class's break, or null when there is none:
 * - running:  "On a break until 5 Jan"
 * - booked:   "Break from 18 Dec to 5 Jan"
 * - just over: "Back from a break on 5 Jan"
 * Every list in the tutor UI reads it from here, so Home, the Classes cards
 * and the banner say the same thing (Dec 2026: the paused line vanished and
 * nothing said the classes had come back).
 */
export function breakLine(c: Pick<ClassItem, 'pause' | 'breakEndedAt'>): string | null {
  const p = c.pause;
  if (p?.active) return p.end ? `On a break until ${shortDate(p.end)}` : 'On a break';
  if (p) {
    if (p.start && p.end) return `Break from ${shortDate(p.start)} to ${shortDate(p.end)}`;
    if (p.start) return `Break from ${shortDate(p.start)}`;
    return p.end ? `Break booked until ${shortDate(p.end)}` : 'Break booked';
  }
  if (c.breakEndedAt) return `Back from a break on ${shortDate(c.breakEndedAt)}`;
  return null;
}

/** The short tag for a class card's corner. */
export function stateTagLabel(c: ClassItem): { label: string; tone: 'brand' | 'warning' | 'outline' | 'dark' } {
  if (c.state === 'paused' && c.pause?.active) {
    return { label: c.pause.end ? `Paused until ${shortDate(c.pause.end)}` : 'Paused', tone: 'outline' };
  }
  if (c.pause && !c.pause.active) {
    return { label: c.pause.start ? `Break from ${shortDate(c.pause.start)}` : 'Break booked', tone: 'warning' };
  }
  const t = STATE_TAG[c.state];
  return { label: t.short, tone: t.tone };
}

/** The grey line under a class name on a phone (m08). */
export function classSubline(c: ClassItem): string {
  const seatText = c.seats ? `${c.students} of ${c.seats} seats` : plural(c.students, 'student');
  let parts: (string | null)[];
  switch (c.state) {
    case 'draft':
      parts = ['Draft · not published yet'];
      break;
    case 'paused':
      parts = [breakLine(c) ?? 'On a break', plural(c.students, 'student')];
      break;
    case 'fix':
      parts = ['No upcoming session', plural(c.students, 'student')];
      break;
    default:
      parts = [c.schedule, seatText];
      // Announced, not started (or just over): say so, or the Pause looks
      // like it did nothing.
      {
        const line = breakLine(c);
        if (line) parts.unshift(line);
      }
  }
  if (c.visibility === 'private' && c.state !== 'draft') parts.push('Private');
  return parts.filter(Boolean).join(' · ');
}
