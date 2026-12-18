/**
 * The Phase 3 spotlight tour: what each role is shown, and where the tour's progress
 * lives. Pure data and small functions, so it is tested without a browser; the overlay
 * (components/welcome/WelcomeTour.tsx) only draws it.
 *
 * A stop names the page it belongs on (`route`, null = stay where you are), a list of
 * targets to try in order (`[data-tour="..."]`; the first VISIBLE one is spotlit), and
 * the card text. If no target is visible the card shows centred with no spotlight, so
 * a page that has not got its own marker yet still tells its story. A stop with
 * `onlyIfTarget` is skipped instead when its target is missing (a class card the
 * tutor has none of, a conversation the parent has none of).
 *
 * Progress is kept in sessionStorage: closing the tab ends the tour, and "Replay tour"
 * in Settings starts it again.
 */

import type { WelcomeRole } from './version';

export interface TourStop {
  id: string;
  route: string | null;
  targets: string[];
  title: string;
  body: string;
  onlyIfTarget?: boolean;
  /**
   * What changes on a phone, where the side navigation is not there: the same stop
   * can need another page (Profile holds Feedback and Coupons) and other targets.
   */
  phone?: Partial<Pick<TourStop, 'route' | 'targets' | 'title' | 'body'>>;
}

/** The stop as it should be shown on this device. */
export function resolveStop(stop: TourStop, isPhone: boolean): TourStop {
  return isPhone && stop.phone ? { ...stop, ...stop.phone } : stop;
}

/** Fired on window when a tour ends or is skipped, so a page that stood aside for it can come back. */
export const TOUR_ENDED_EVENT = 'itutor:tour-ended';

export interface TourState {
  role: WelcomeRole;
  index: number;
  /** A teacher who was verified before: the verification stop reads differently. */
  reverify?: boolean;
}

export const tourTarget = (name: string) => `[data-tour="${name}"]`;
const nav = (id: string) => tourTarget(`nav-${id}`);

const TUTOR: TourStop[] = [
  { id: 'home', route: '/tutor/dashboard', targets: [tourTarget('urgent'), nav('home')], title: 'Anything urgent shows here first', body: 'When something needs you, it is at the top of Home. With nothing urgent, this is where it will appear.' },
  { id: 'create-class', route: '/tutor/classes', targets: [tourTarget('create-class'), nav('classes')], title: 'Create and manage your classes here', body: 'Your classes live in one place.', phone: { targets: [nav('classes')] } },
  { id: 'class-card', route: '/tutor/classes', targets: [tourTarget('class-card')], onlyIfTarget: true, title: 'Sessions now live inside each class', body: 'Open a class to see its sessions. Private classes ask you to approve join requests.' },
  { id: 'messages', route: '/tutor/messages', targets: [tourTarget('message-list'), nav('messages')], title: 'New messages arrive here', body: 'The badge counts what you have not read.' },
  { id: 'business', route: null, targets: [nav('insights'), nav('coupons'), nav('profile')], title: 'My Business moved here', body: 'Insights and Coupons & promotions each have their own place now.', phone: { route: '/tutor/profile', targets: [tourTarget('coupons-row')], body: 'Coupons & promotions has its own place now. On a phone it is under Profile.' } },
  { id: 'feedback', route: null, targets: [nav('clients'), nav('profile')], title: 'Feedback has moved', body: 'It used to be called Clients. Feedback is on by default.', phone: { route: '/tutor/profile', targets: [tourTarget('feedback-row')], body: 'It used to be called Clients. On a phone, Feedback is under Profile.' } },
  { id: 'verification', route: '/tutor/profile', targets: [tourTarget('verification-row'), nav('profile')], title: 'New verification: get verified here', body: 'A few quick steps earn the iTutor Verified badge.' },
];

const STUDENT: TourStop[] = [
  { id: 'home', route: '/student/dashboard', targets: [tourTarget('next-steps'), nav('home')], title: 'Your next steps show here', body: 'What is next, and anything urgent, is at the top of Home.' },
  { id: 'classes', route: '/student/classes', targets: [tourTarget('bookings'), nav('classes')], title: 'Bookings are now inside Classes', body: 'Your classes and your bookings are in the same place.' },
  { id: 'messages', route: '/student/messages', targets: [tourTarget('message-list'), nav('messages')], title: 'Message requests need accepting first', body: 'When someone new writes to you, accept the request before you chat.' },
  { id: 'explore', route: '/student/find-tutors', targets: [tourTarget('school-filter'), nav('explore')], title: 'Find tutors by school', body: 'Filter Explore to people from your school.' },
  { id: 'settings', route: '/student/settings', targets: [tourTarget('billing'), tourTarget('reminders')], title: 'Subscriptions moved to Billing. Reminders are on', body: 'Manage what you pay for in Billing, and choose when to be reminded about lessons.' },
];

const PARENT: TourStop[] = [
  { id: 'home', route: '/parent/dashboard', targets: [tourTarget('children'), nav('home')], title: 'Your children are here', body: 'Link a child to see their classes and progress.' },
  { id: 'classes', route: '/parent/my-classes', targets: [tourTarget('approvals'), nav('classes')], title: 'Approvals and subscriptions are inside Classes', body: 'Approve a booking and manage a subscription without leaving Classes.' },
  { id: 'account', route: '/parent/settings', targets: [nav('account')], title: 'These moved into Account', body: 'Children, Calendar, Feedback and Rewards are all in Account now.' },
  { id: 'messages', route: '/parent/messages', targets: [tourTarget('child-conversation')], onlyIfTarget: true, title: 'You can read your child’s chats with teachers', body: 'Read only: you can see the conversation but not reply.' },
];

const BY_ROLE: Record<WelcomeRole, TourStop[]> = { tutor: TUTOR, student: STUDENT, parent: PARENT };

export function stopsFor(role: WelcomeRole, opts: { reverify?: boolean } = {}): TourStop[] {
  return BY_ROLE[role].map((s) =>
    s.id === 'verification' && opts.reverify
      ? { ...s, title: 'Your badge is hidden until you verify again', body: 'This is not a rejection. Verify here to bring the badge back.' }
      : s
  );
}

// ── Progress ────────────────────────────────────────────────────────────────

export const TOUR_KEY = 'itutor.welcome.tour';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function startTour(store: Store, role: WelcomeRole, opts: { reverify?: boolean } = {}): string | null {
  const state: TourState = { role, index: 0, reverify: opts.reverify === true };
  try {
    store.setItem(TOUR_KEY, JSON.stringify(state));
  } catch {
    return null;
  }
  return stopsFor(role, opts)[0]?.route ?? null;
}

export function readTour(store: Store): TourState | null {
  try {
    const raw = store.getItem(TOUR_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as TourState;
    if (!['tutor', 'student', 'parent'].includes(s.role) || !Number.isInteger(s.index) || s.index < 0) return null;
    return s;
  } catch {
    return null;
  }
}

export function saveTourIndex(store: Store, state: TourState, index: number) {
  try {
    store.setItem(TOUR_KEY, JSON.stringify({ ...state, index }));
  } catch {
    /* the tour just stops being resumable */
  }
}

export function endTour(store: Store) {
  try {
    store.removeItem(TOUR_KEY);
  } catch {
    /* nothing to do */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(TOUR_ENDED_EVENT));
}

/** True while a tour is running in this tab. */
export function tourRunning(store: Store): boolean {
  return readTour(store) !== null;
}

/** The next stop index after `from`, or null when the tour is over. */
export function nextStopIndex(stops: TourStop[], from: number): number | null {
  return from + 1 < stops.length ? from + 1 : null;
}
