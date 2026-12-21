/**
 * The tutor's setup checklist, computed from real data on every request.
 *
 * Nothing here is a stored "done" flag: each item reads the rows the step
 * actually writes, so an item disappears as soon as the tutor has done it and
 * stays gone after signing out and in again. The Home checklist
 * (/api/tutor/home), the Profile step table and the old dashboard's
 * "Finish setting up your profile" line all read this one function.
 *
 * Items (all can be completed by the tutor from the linked page):
 * - profile:   a photo AND a bio (profiles.avatar_url, profiles.bio)
 * - class:     at least one PUBLISHED, unarchived group class
 * - oneOnOne:  1:1 times (tutor_availability_rules) AND a rate above 0 on a
 *              subject (tutor_subjects.price_per_hour_ttd) — or the tutor has
 *              turned 1:1 off (profiles.pause_1on1), which is a choice, not a
 *              missing step
 * - phone:     a phone number (profiles.phone_number)
 * - payouts:   a payout account (tutor_payout_accounts) WITH an address on it. An
 *              account saved before addresses were asked for stays an open item
 *              until the address is added (it is required only once there is an
 *              account; nobody is asked for an address without one).
 *
 * Email confirmation is deliberately NOT an item: there is no action in the
 * app to confirm it, and Google sign-ups are confirmed by definition, so it
 * would be an item the tutor cannot complete.
 */

import { addressComplete, sanitizeAddress } from '@/lib/tutor/payoutAddress';

type Db = { from: (table: string) => any };

export type SetupItemId = 'profile' | 'class' | 'oneOnOne' | 'phone' | 'payouts';

export type SetupItem = {
  id: SetupItemId;
  title: string;
  detail: string;
  href: string;
  done: boolean;
};

export type TutorSetup = {
  items: SetupItem[];
  /** Ids only, for quick checks. */
  done: Record<SetupItemId, boolean>;
  allDone: boolean;
};

export async function computeTutorSetup(db: Db, tutorId: string): Promise<TutorSetup> {
  const [profileRes, classRes, availRes, subjectsRes, payoutRes] = await Promise.all([
    db.from('profiles').select('avatar_url, bio, pause_1on1, phone_number').eq('id', tutorId).maybeSingle(),
    db
      .from('groups')
      .select('id', { count: 'exact', head: true })
      .eq('tutor_id', tutorId)
      .eq('status', 'PUBLISHED')
      .is('archived_at', null),
    db.from('tutor_availability_rules').select('id', { count: 'exact', head: true }).eq('tutor_id', tutorId),
    db.from('tutor_subjects').select('price_per_hour_ttd').eq('tutor_id', tutorId),
    db.from('tutor_payout_accounts').select('tutor_id, payout_metadata').eq('tutor_id', tutorId).maybeSingle(),
  ]);

  const p: any = profileRes?.data ?? null;
  const profileDone = Boolean(p?.avatar_url && String(p?.bio ?? '').trim());
  const classDone = (classRes?.count ?? 0) > 0;
  const hasTimes = (availRes?.count ?? 0) > 0;
  const hasRate = ((subjectsRes?.data ?? []) as any[]).some((s) => Number(s?.price_per_hour_ttd ?? 0) > 0);
  const oneOnOneDone = (hasTimes && hasRate) || p?.pause_1on1 === true;
  const phoneDone = String(p?.phone_number ?? '').replace(/\D/g, '').length >= 7;
  const account: any = payoutRes?.data ?? null;
  const meta: any = account?.payout_metadata ?? {};
  const addressOnFile =
    (meta.address_details && addressComplete(sanitizeAddress(meta.address_details))) ||
    (typeof meta.address === 'string' && meta.address.trim() !== '');
  const payoutsDone = Boolean(account) && Boolean(addressOnFile);

  const items: SetupItem[] = [
    { id: 'profile', title: 'Add a photo and bio', detail: 'Families see who is teaching', href: '/tutor/profile/edit', done: profileDone },
    { id: 'class', title: 'Publish a class', detail: 'Add a schedule and price', href: '/tutor/classes/new', done: classDone },
    {
      id: 'oneOnOne',
      title: 'Set up one-on-one lessons',
      detail: hasTimes && !hasRate ? 'Add your hourly rate' : !hasTimes && hasRate ? 'Add the times families can book' : 'Your times and hourly rate',
      href: '/tutor/availability',
      done: oneOnOneDone,
    },
    { id: 'phone', title: 'Add your phone number', detail: 'So we can reach you about classes and payments', href: '/tutor/settings?section=profile', done: phoneDone },
    {
      id: 'payouts',
      title: account ? 'Add your payout address' : 'Add your payout account',
      detail: account ? 'It goes with your bank details' : 'So you get paid',
      href: account ? '/tutor/payout-address' : '/tutor/wallet?payout=1',
      done: payoutsDone,
    },
  ];

  return {
    items,
    done: { profile: profileDone, class: classDone, oneOnOne: oneOnOneDone, phone: phoneDone, payouts: payoutsDone },
    allDone: items.every((i) => i.done),
  };
}
