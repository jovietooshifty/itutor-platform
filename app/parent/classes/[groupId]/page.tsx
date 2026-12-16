'use client';

// A class, as a parent sees it before paying for it — and it is the SAME screen
// the student sees. <Detail> is the view from /student/explore/[groupId]; this
// route supplies the parent shell, the parent's CTA, and nothing else.
//
// It used to be a thinner parent-only page: banner, tutor, schedule, price. That
// was a second description of one class, and the parent got the worse of the two
// — no reviews, no "what secure-your-spot means", no session agenda — while being
// the person least able to judge the class without them. A student has sat in
// classes like it; a parent is buying on the page alone.
//
// THE ORDER: read the class, choose the child, then pay. Choosing the child runs
// the §5 checks through ChildPickerCheck, and a schedule clash or level mismatch
// can refuse the enrolment. That has to happen before a card is entered, which is
// the whole reason it is a step and not a dropdown on the payment form.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Check, Clock, Loader2, Users, X } from 'lucide-react';
import ParentShell from '@/components/parent/ParentShell';
import ChildPickerCheck from '@/components/parent/ChildPickerCheck';
import { Detail, isCrashCourse, preorderFor, type GroupData } from '@/components/classes/ClassDetailView';
import { fetchClassDetail } from '@/lib/classes/fetchClassDetail';
import { hasAnyPrice } from '@/lib/payments/groupPricing';
import CheckoutCreditsChoice, { type CreditChoice } from '@/components/credits/CheckoutCreditsChoice';
import { invalidateCredits } from '@/lib/credits/useCredits';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import { DetailScreen, DetailSkeleton, EmptyCard } from '@/components/parent/v2/DetailScreen';
import { Sheet } from '@/components/parent/v2/Sheet';
import { SecureSpotTermsV2 } from '@/components/classes/SecureSpotTermsV2';
import { ParentClassDetailV2, type ChildEnrolment } from '@/components/parent/v2/ParentClassDetailV2';
import ParentV2Shell from '@/components/parent/v2/ParentV2Shell';
import { parentInitials } from '@/components/parent/v2/initials';
import StudentEnrolledClassV2 from '@/components/student/v2/StudentEnrolledClassV2';
import ParentClassBillingV2 from '@/components/parent/v2/ParentClassBillingV2';
import { useProfile } from '@/lib/hooks/useProfile';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui';
import { useCouponCode, usePriceQuote } from '@/lib/promotions/couponLink';
import { CouponPriceNote } from '@/components/promotions/CouponPriceNote';

/** Class ids are uuids. Anything else cannot be a class, so it is not fetched. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ParentClassPage() {
  // Same ClassContent, same enrolment logic; only the presentation forks.
  if (isNewUiEnabled()) return <ClassContent v2 />;
  return (
    <ParentShell>
      <ClassContent />
    </ParentShell>
  );
}

function ClassContent({ v2 = false }: { v2?: boolean }) {
  const { groupId } = useParams<{ groupId: string }>();
  // v2 only: which of THIS parent's children are already in the class. The
  // old view read group.enrolled, which is about the viewer (the parent, who is
  // never a member), so it offered "Join class" to a child already in it.
  const [childEnrolments, setChildEnrolments] = useState<ChildEnrolment[]>([]);
  const [childCount, setChildCount] = useState<number | null>(null);
  const loadChildren = useCallback(async () => {
    try {
      const summary = await fetch('/api/parent/children/summary', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { children: [] }));
      const kids: Array<{ id: string; name: string }> = summary.children ?? [];
      setChildCount(kids.length);
      const found = await Promise.all(
        kids.map(async (c) => {
          const ov = await fetch(`/api/parent/children/${c.id}/overview`, { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          const e = (ov?.enrollments ?? []).find((x: { groupId: string }) => x.groupId === groupId);
          if (!e) return null;
          if (['approved', 'active'].includes(e.status)) return { childId: c.id, childName: c.name, status: 'in' as const };
          if (e.status === 'pending') return { childId: c.id, childName: c.name, status: 'pending' as const };
          return null;
        })
      );
      setChildEnrolments(found.filter((x): x is ChildEnrolment => x !== null));
    } catch {
      setChildCount(0);
    }
  }, [groupId]);
  useEffect(() => {
    if (v2) void loadChildren();
  }, [v2, loadChildren]);
  const [group, setGroup] = useState<GroupData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [readyChildId, setReadyChildId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The parent's own credits (migration 268) can pay a whole month of the
  // child's class.
  const [creditChoice, setCreditChoice] = useState<CreditChoice>('none');
  // A coupon from the class's share link (?coupon=), and the price the chosen
  // child will be charged: the class promotion, the child's own scholarship
  // (which a parent's browser cannot read — the quote route proves the link)
  // and the coupon, cheapest first. Same resolver as checkout.
  const [couponCode, clearCoupon] = useCouponCode(groupId);
  const childQuote = usePriceQuote(groupId, {
    coupon: couponCode,
    childId: readyChildId,
    enabled: v2 && pickerOpen && Boolean(readyChildId),
  });
  // A free scholarship for this child: no card, no credits.
  const childFree = Boolean(readyChildId) && childQuote?.best?.price === 0;
  /** Set once the enrolment has actually happened — the modal then reports it. */
  const [done, setDone] = useState<{
    kind: 'enrolled' | 'requested' | 'waitlisted';
    childName: string | null;
    position: number | null;
  } | null>(null);

  // `countAsView` is passed only by the mount effect below. The reloads after
  // enrolling or requesting a seat must not count as browsing the class again.
  const load = useCallback(async (countAsView = false) => {
    // A malformed id answers "not found" at once. It used to go to
    // /api/groups/[id], which tries its select tiers and a bare fallback
    // before giving up with a 500, while the page sat on skeletons.
    if (!UUID_RE.test(groupId ?? '')) {
      setGroup(null);
      setLoading(false);
      return;
    }
    // Same loader the student page uses, so the two cannot disagree about what
    // this class is.
    const mapped = await fetchClassDetail(groupId, { countAsView });
    setGroup(mapped);
    setLoading(false);
  }, [groupId]);

  useEffect(() => {
    void load(true);
  }, [load]);

  // A child the tutor approved for this (paid) class and who is not paid for
  // yet. The class payload describes the PARENT's own membership, so this is
  // read separately — it is what makes the button say "Pay now to join".
  const [approvedChildName, setApprovedChildName] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/classes/awaiting-payment', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((j) => {
        if (cancelled) return;
        const hit = (Array.isArray(j?.items) ? j.items : []).find((i: any) => i.groupId === groupId);
        setApprovedChildName(hit ? (hit.studentName ?? 'Your child') : null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [groupId, done]);

  // WHICH VIEW. When a child of this parent holds a seat, the parent sees the
  // student's own class page (read-only, about that child) instead of the
  // browse view; with no child in the class they keep the browse view, which is
  // where a child is enrolled. The API decides, because the rule (a live paid
  // enrolment, or a member of a free class) is server data the browser cannot
  // read for someone else's child. Re-read after an enrolment so the page
  // flips to the class view the moment the first child is in.
  const { profile: parentProfile } = useProfile();
  const [inClass, setInClass] = useState<{
    children: Array<{ id: string; name: string; seatType: 'online' | 'physical' | null }>;
    attendance: Record<string, Record<string, 'attended' | 'late' | 'missed'>>;
  } | null>(null);
  const [viewChildId, setViewChildId] = useState<string | null>(null);
  // Billing opens a class for one child (`?child=`), at its billing section.
  // Read once from the URL rather than useSearchParams, which would need a
  // Suspense boundary around the whole page.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const child = new URLSearchParams(window.location.search).get('child');
    if (child) setViewChildId(child);
  }, []);
  // A child asked to join and the parent came from that request
  // (`?forChild=`): the child is known, so nothing asks the parent to pick one
  // and the payment sheet opens by itself once the page has loaded.
  const [forChildId, setForChildId] = useState<string | null>(null);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const child = new URLSearchParams(window.location.search).get('forChild');
    if (child) setForChildId(child);
  }, []);
  useEffect(() => {
    if (!v2 || !forChildId || autoOpened.current) return;
    if (loading || !group || inClass === null || childCount === null) return;
    autoOpened.current = true;
    // A child already in this class has nothing to pay for here.
    if (inClass.children.length > 0) return;
    setReadyChildId(null);
    setPickerOpen(true);
  }, [v2, forChildId, loading, group, inClass, childCount]);
  useEffect(() => {
    if (!v2) return;
    let cancelled = false;
    fetch(`/api/parent/classes/${groupId}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { children: [], attendance: {} }))
      .then((j) => {
        if (!cancelled) setInClass({ children: Array.isArray(j?.children) ? j.children : [], attendance: j?.attendance ?? {} });
      })
      .catch(() => {
        if (!cancelled) setInClass({ children: [], attendance: {} });
      });
    return () => { cancelled = true; };
  }, [v2, groupId, done]);
  const enrolledKids = inClass?.children ?? [];

  // Held until the children are known too: rendering before then drew the
  // browse view ("Choose a child and pay") for a class a child is already
  // in, and then swapped it for the enrolled view.
  if (v2 && (inClass === null || (enrolledKids.length === 0 && (loading || (group && childCount === null))))) {
    return (
      <DetailScreen backLabel="Back" fallbackHref="/parent/classes">
        <DetailSkeleton rows={3} />
      </DetailScreen>
    );
  }
  if (v2 && !group) {
    return (
      <DetailScreen backLabel="Back" fallbackHref="/parent/classes" title="Class not found">
        <EmptyCard title="This class is not available" body="It may have ended, or the tutor took it off the marketplace." />
      </DetailScreen>
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center py-32">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-brand" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h1 className="text-2xl font-bold text-ink">Class not found</h1>
        <Link href="/parent/classes" className="mt-4 inline-block font-semibold text-brand-deep">
          ← Back to classes
        </Link>
      </div>
    );
  }

  // WHICH PREDICATE DECIDES THE ROUTE
  //
  // hasAnyPrice, not isPaidGroup — because the free route accepts exactly
  // !hasAnyPrice and refuses everything else with a 402. Routing on the wider
  // test is what makes the two sides agree by construction rather than by
  // both happening to read the same fields.
  //
  // isPaidGroup also asks about pricing_model, and this page is holding an API
  // payload, not a database row: on production the winning select in
  // /api/groups/[groupId] omitted pricing_model entirely, so a TT$130/mo class
  // answered isPaidGroup() === false and every parent enrolling a child hit
  // "This class is paid. Use the subscribe flow" — from the free route they
  // should never have been sent to. The select is fixed, but the page should
  // not be one absent field away from giving a paid seat away for nothing.
  //
  // A price the parent can SEE is the honest test, and it is the one the
  // student's own JoinFlow already uses (`price > 0` → subscribe). The two
  // paths through the same <Detail> now decide this the same way.
  const isPaid = hasAnyPrice(group);

  // A class that has not started yet is sold as a one-time held charge, not a
  // subscription — and the parent has to be buying the same product as the
  // student, or the two of them end up on different billing terms for the same
  // seat. This page used to send every priced class to /subscribe, which meant
  // a preorder class became a recurring subscription in a parent's hands, and
  // failed outright once the child had a secure-spot hold of their own.
  const preorder = preorderFor(group);
  const isPreorder = Boolean(preorder);

  const enroll = async (childId: string) => {
    setBusy(true);
    setError(null);
    try {
      // Preorder before price: a free preorder class is still a reservation, and
      // routing it to the plain join would give the child a roster row where the
      // student path gives them a held place. The direct route still refuses
      // anything priced, so a mistake here cannot hand out a paid seat.
      const credits = isPaid && !isPreorder && !childFree && !isCrashCourse(group) ? creditChoice : 'none';
      const endpoint = isPreorder
        ? '/api/parent/enroll-child/secure-spot'
        : credits === 'one_month'
          ? '/api/parent/enroll-child/credit-month'
          : isPaid
            ? '/api/parent/enroll-child/subscribe'
            : '/api/parent/enroll-child';

      const res = await fetch(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            childId,
            groupId: group.id,
            // The monthly subscribe and the credit month both price the coupon
            // in (the credit quote shown in the sheet already does).
            ...((endpoint === '/api/parent/enroll-child/subscribe' || endpoint === '/api/parent/enroll-child/credit-month') &&
            couponCode
              ? { couponCode }
              : {}),
          }),
        }
      );
      if (credits !== 'none') invalidateCredits();
      const json = await res.json();
      if (json?.reason === 'coupon_unavailable') clearCoupon();
      if (!res.ok) {
        // detail carries the database's own words when a write fails. Without it
        // the banner said only "Failed to create enrollment", which named
        // neither the cause nor anything a parent could do about it.
        setError([json.error, json.detail].filter(Boolean).join(' — ') || 'Could not continue.');
        return;
      }
      if (res.status === 202 && json.waitlisted) {
        // A waitlist place is an outcome, not a failure — it used to be shown in
        // the red error banner, which read as "that did not work" to a parent
        // who had in fact just been given a position in the queue.
        setDone({ kind: 'waitlisted', childName: json.childName ?? null, position: json.position ?? null });
        return;
      }
      if (json.checkout_url) {
        window.location.href = json.checkout_url;
        return;
      }
      // A free reservation, or a month the parent's credits covered, completes
      // without Stripe — there is no checkout to send them to.
      if (json.free || json.completed) {
        setDone({ kind: 'enrolled', childName: json.childName ?? null, position: null });
        await load();
        if (v2) void loadChildren();
        return;
      }
      // The modal used to close on success and say nothing at all. A parent who
      // has just enrolled somebody else needs to be told it happened, to whom,
      // and — when the tutor gates joins — that it is not finished yet.
      setDone({
        kind: json.status === 'pending' ? 'requested' : 'enrolled',
        childName: json.childName ?? null,
        position: null,
      });
      await load();
      if (v2) void loadChildren();
    } catch {
      setError('Could not continue.');
    } finally {
      setBusy(false);
    }
  };

  if (v2) {
    const kids = childCount ?? 0;
    const pickerSheet = (
        <Sheet
          open={pickerOpen}
          onClose={() => {
            setPickerOpen(false);
            setDone(null);
          }}
          title={done ? 'Done' : forChildId ? 'Ready to continue?' : 'Who is this for?'}
          footer={
            done ? (
              <>
                <Button block size="lg" onClick={() => { setDone(null); setPickerOpen(false); }}>
                  Done
                </Button>
              </>
            ) : (
              <Button
                block
                size="lg"
                disabled={!readyChildId || busy}
                onClick={() => {
                  if (readyChildId) void enroll(readyChildId);
                }}
              >
                {busy
                  ? 'Working…'
                  : isPaid
                    ? isPreorder
                      ? 'Continue to secure the spot'
                      : childFree
                        ? 'Join for free'
                        : 'Continue to payment'
                    : group.require_join_requests
                      ? 'Send request'
                      : 'Join class'}
              </Button>
            )
          }
        >
          {done ? (
            <ConfirmationV2 done={done} className={group.name} />
          ) : (
            <>
              <p className="font-body text-[14px] text-ink-muted">
                {isPaid ? 'You pay; they are the one enrolled.' : 'They are the one enrolled.'}
              </p>
              {/* ChildPickerCheck runs the §5 checks (schedule clash, level)
                  before any card is entered. Reused as is. */}
              <ChildPickerCheck groupId={group.id} onReady={setReadyChildId} showHeading={false} variant="ds" fixedChildId={forChildId} />
              {/* The chosen child's price: a coupon from the link, their
                  scholarship, or the class promotion. */}
              {isPaid && !isPreorder && readyChildId ? <CouponPriceNote quote={childQuote} /> : null}
              {isPaid && !isPreorder && !childFree && !isCrashCourse(group) ? (
                <CheckoutCreditsChoice
                  groupId={group.id}
                  value={creditChoice}
                  onChange={setCreditChoice}
                  variant="ds"
                  childId={readyChildId}
                  couponCode={couponCode}
                />
              ) : null}
              {/* Securing a spot: the terms again at the point of choosing,
                  before the parent is sent to the card form. */}
              {isPreorder && preorder ? (
                <SecureSpotTermsV2 preorder={preorder} priceMonthly={group.price_monthly} audience="parent" compact />
              ) : null}
              {error ? (
                <p role="alert" className="font-body text-[13px] font-extrabold text-danger">{error}</p>
              ) : null}
            </>
          )}
        </Sheet>
    );

    if (enrolledKids.length > 0) {
      const active = enrolledKids.find((k) => k.id === viewChildId) ?? enrolledKids[0];
      return (
        <ParentV2Shell initials={parentInitials(parentProfile)} nav={false} width="wide">
          <div className="flex flex-col gap-ds-4">
            {error ? (
              <p role="alert" className="rounded-ds-card bg-danger-soft px-ds-card py-ds-2 font-body text-[14px] font-extrabold text-danger">
                {error}
              </p>
            ) : null}
            {/* Only when more than one of their children is in this class. */}
            {enrolledKids.length > 1 ? (
              <div className="flex flex-wrap items-center gap-ds-2" role="group" aria-label="Child">
                {enrolledKids.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    aria-pressed={k.id === active.id}
                    onClick={() => setViewChildId(k.id)}
                    className={cn(
                      'h-11 rounded-ds-sm bw-bold px-ds-3 font-body text-[15px] font-extrabold cursor-pointer',
                      k.id === active.id ? 'border-ink bg-ink text-on-ink' : 'ds-press border-border-strong bg-surface-card text-ink'
                    )}
                  >
                    {k.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            ) : null}
            <StudentEnrolledClassV2
              key={active.id}
              groupId={groupId}
              parentView={{
                childId: active.id,
                childName: active.name,
                seat: active.seatType,
                attendance: inClass?.attendance?.[active.id] ?? {},
                backHref: '/parent/my-classes',
                onEnrolAnother:
                  childCount !== null && childCount > Math.max(childEnrolments.length, enrolledKids.length)
                    ? () => {
                        setError(null);
                        setReadyChildId(null);
                        setPickerOpen(true);
                      }
                    : undefined,
              }}
            />
            {/* The class's billing for this child: next payment, history,
                credits, pause or cancel. It used to be its own page under
                Billing (removed 13 Dec 2026). Nothing for a free class. */}
            <ParentClassBillingV2 key={`billing:${active.id}`} groupId={groupId} childId={active.id} />
          </div>
          {pickerSheet}
        </ParentV2Shell>
      );
    }

    return (
      <DetailScreen backLabel="Back" fallbackHref="/parent/classes" width="wide">
        {error ? (
          <p role="alert" className="rounded-ds-card bg-danger-soft px-ds-card py-ds-2 font-body text-[14px] font-extrabold text-danger">
            {error}
          </p>
        ) : null}
        <ParentClassDetailV2
          group={group}
          enrolments={childEnrolments}
          hasChildren={childCount === null || kids > 0}
          canAddChild={childCount === null ? false : childEnrolments.length < kids}
          isPaid={isPaid}
          isPreorder={isPreorder}
          childKnown={Boolean(forChildId)}
          onJoin={() => {
            setError(null);
            setReadyChildId(null);
            setPickerOpen(true);
          }}
        />
        {pickerSheet}
      </DetailScreen>
    );
  }

  return (
    <>
      {/* No back link here: <Detail> renders its own "← All classes", and two
          of them stacked is what the parent page used to show. */}
      {error && (
        <p className="mb-3 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {/* Every CTA inside the view funnels through onJoin, so the parent flow
          replaces the student's join without the view knowing which it is. */}
      <Detail
        group={group}
        variant="parent"
        approvedChildName={approvedChildName}
        onJoin={() => {
          setError(null);
          setReadyChildId(null);
          setPickerOpen(true);
        }}
      />

      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center"
          // Clearing `done` matters: dismissing on the backdrop without it would
          // leave the confirmation staged, and the next Join press would open on
          // a message about the enrolment before it.
          onClick={() => {
            setPickerOpen(false);
            setDone(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="my-auto w-full max-w-md space-y-3 rounded-2xl border border-border bg-background p-5 shadow-xl"
          >
            {done ? (
              <Confirmation
                done={done}
                className={group.name}
                onClose={() => {
                  setDone(null);
                  setPickerOpen(false);
                }}
              />
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-ink">Who is this for?</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {isPaid
                        ? 'You pay; they are the one enrolled.'
                        : 'They are the one enrolled.'}
                    </p>
                  </div>
                  <button
                    onClick={() => setPickerOpen(false)}
                    className="text-muted-foreground hover:text-ink"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                {/* The dialog's own h2 already asks it. */}
                <ChildPickerCheck groupId={group.id} onReady={setReadyChildId} showHeading={false}/>

                {isPaid && !isPreorder && !isCrashCourse(group) ? (
                  <CheckoutCreditsChoice groupId={group.id} value={creditChoice} onChange={setCreditChoice} childId={readyChildId} couponCode={couponCode} />
                ) : null}

                <button
                  onClick={() => readyChildId && enroll(readyChildId)}
                  disabled={!readyChildId || busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#0d2318] hover:bg-brand-deep disabled:opacity-50"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Users className="size-4" />}
                  {isPaid
                    ? 'Continue to payment'
                    : group.require_join_requests
                      ? 'Send request'
                      : 'Join class'}
                </button>
            </>
          )}
        </div>
      </div>
    )}
    </>
  );
}

/**
 * What happened, said plainly, before the modal closes.
 *
 * Three outcomes, and the difference between them matters to a parent: enrolled
 * is finished, requested is not, and a waitlist place is neither a failure nor a
 * seat. The old flow closed the modal silently on the first, and put the third
 * in the red error banner.
 */
function Confirmation({
  done,
  className,
  onClose,
}: {
  done: { kind: 'enrolled' | 'requested' | 'waitlisted'; childName: string | null; position: number | null };
  className: string;
  onClose: () => void;
}) {
  const who = done.childName ?? 'Your child';

  const copy = {
    enrolled: {
      title: `${who} is in ${className}`,
      body: 'They can see the class and its sessions on their own account now. You will get their attendance and any feedback the tutor writes.',
    },
    requested: {
      title: `Request sent for ${who}`,
      body: `The tutor approves who joins ${className}. Nothing else is needed from you — you will hear when they answer, and ${who} is not in the class until they do.`,
    },
    waitlisted: {
      title: `${who} is on the waitlist`,
      body: done.position
        ? `The class is full. They are number ${done.position} in the queue, and we will tell you if a place opens.`
        : 'The class is full. We will tell you if a place opens.',
    },
  }[done.kind];

  return (
    <div className="space-y-4 text-center">
      <div
        className={`mx-auto mt-1 grid size-12 place-items-center rounded-2xl ${
          done.kind === 'waitlisted' ? 'bg-amber-500' : 'bg-brand'
        }`}
      >
        {done.kind === 'waitlisted' ? (
          <Clock className="size-6 text-white" />
        ) : (
          <Check className="size-6 text-white" />
        )}
      </div>

      <div>
        <h2 className="text-lg font-bold text-ink">{copy.title}</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">{copy.body}</p>
      </div>

      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Link
          href="/parent/children"
          className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#0d2318] hover:bg-brand-deep"
        >
          See their classes
        </Link>
        <button
          onClick={onClose}
          className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-ink hover:bg-muted"
        >
          Done
        </button>
      </div>
    </div>
  );
}

/** The v2 sheet's outcome copy. Same three outcomes as Confirmation. */
function ConfirmationV2({
  done,
  className,
}: {
  done: { kind: 'enrolled' | 'requested' | 'waitlisted'; childName: string | null; position: number | null };
  className: string;
}) {
  const who = done.childName ?? 'Your child';
  const copy = {
    enrolled: {
      title: `${who} is in ${className}`,
      body: 'They can see the class and its sessions on their own account now. You get their attendance and any feedback the tutor writes.',
    },
    requested: {
      title: `Request sent for ${who}`,
      body: `The tutor approves who joins ${className}. Nothing else is needed from you. You will hear when they answer, and ${who} is not in the class until they do.`,
    },
    waitlisted: {
      title: `${who} is on the waitlist`,
      body: done.position
        ? `The class is full. They are number ${done.position} in the queue, and we will tell you if a place opens.`
        : 'The class is full. We will tell you if a place opens.',
    },
  }[done.kind];
  return (
    <div className="flex flex-col gap-ds-2">
      <p className="font-display text-[18px] font-extrabold text-ink">{copy.title}</p>
      <p className="font-body text-[14px] text-ink-muted">{copy.body}</p>
    </div>
  );
}
