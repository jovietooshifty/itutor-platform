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
 * - payouts:   a payout account (tutor_payout_accounts)
 *
 * Email confirmation is deliberately NOT an item: there is no action in the
 * app to confirm it, and Google sign-ups are confirmed by definition, so it
 * would be an item the tutor cannot complete.
 */

type Db = { from: (table: string) => any };

export type SetupItemId = 'profile' | 'class' | 'oneOnOne' | 'payouts';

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
    db.from('profiles').select('avatar_url, bio, pause_1on1').eq('id', tutorId).maybeSingle(),
    db
      .from('groups')
      .select('id', { count: 'exact', head: true })
      .eq('tutor_id', tutorId)
      .eq('status', 'PUBLISHED')
      .is('archived_at', null),
    db.from('tutor_availability_rules').select('id', { count: 'exact', head: true }).eq('tutor_id', tutorId),
    db.from('tutor_subjects').select('price_per_hour_ttd').eq('tutor_id', tutorId),
    db.from('tutor_payout_accounts').select('tutor_id').eq('tutor_id', tutorId).maybeSingle(),
  ]);

  const p: any = profileRes?.data ?? null;
  const profileDone = Boolean(p?.avatar_url && String(p?.bio ?? '').trim());
  const classDone = (classRes?.count ?? 0) > 0;
  const hasTimes = (availRes?.count ?? 0) > 0;
  const hasRate = ((subjectsRes?.data ?? []) as any[]).some((s) => Number(s?.price_per_hour_ttd ?? 0) > 0);
  const oneOnOneDone = (hasTimes && hasRate) || p?.pause_1on1 === true;
  const payoutsDone = Boolean(payoutRes?.data);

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
    { id: 'payouts', title: 'Add your payout account', detail: 'So you get paid', href: '/tutor/wallet?payout=1', done: payoutsDone },
  ];

  return {
    items,
    done: { profile: profileDone, class: classDone, oneOnOne: oneOnOneDone, payouts: payoutsDone },
    allDone: items.every((i) => i.done),
  };
}
