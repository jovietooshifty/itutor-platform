'use client';

// /student/explore/[groupId] — the student's entry to a class.
//
// The screen itself now lives in components/classes/ClassDetailView so the
// parent's class page can render the identical view. What stays here is what is
// genuinely student-specific: loading the class, the linked-parent lookup, and a
// join CTA that sends a signed-out visitor to log in first.

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { fetchClassDetail } from '@/lib/classes/fetchClassDetail';
import { useProfile } from '@/lib/hooks/useProfile';
import { supabase } from '@/lib/supabase/client';
import {
  Detail,
  Modal,
  JoinFlow,
  JoinedScreen,
  type GroupData,
  type ParentGate,
  type Step,
} from '@/components/classes/ClassDetailView';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import StudentV2Shell from '@/components/student/v2/StudentV2Shell';
import { StudentClassDetailV2, StudentClassJoinBar } from '@/components/student/v2/StudentClassDetailV2';
import { StudentJoinSheet } from '@/components/student/v2/StudentJoinSheet';
import { useCouponCode, usePriceQuote } from '@/lib/promotions/couponLink';
import { CouponPriceNote } from '@/components/promotions/CouponPriceNote';

export default function ExploreClassDetailPage() {
  const { groupId } = useParams<{ groupId: string }>();
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const [group, setGroup] = useState<GroupData | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<Step>('detail');
  const [hasLinkedParent, setHasLinkedParent] = useState(false);
  // Null until answered. The CTA renders its normal label meanwhile rather than
  // guessing — a button that flickers from "Secure your spot" to "Ask parent"
  // is worse than one that arrives a beat late.
  const [parentGate, setParentGate] = useState<ParentGate | null>(null);
  // A coupon link (?coupon=CODE). Remembered per class so it survives sign-in.
  const [couponCode, clearCoupon] = useCouponCode(groupId);
  // Shown on the class page itself, signed in or not, before the join sheet.
  const couponQuote = usePriceQuote(groupId, { coupon: couponCode, enabled: Boolean(couponCode) });

  // A student already in the class who opens a coupon link (a teacher's offer
  // in chat, a notification) goes to their own class page: the coupon cannot
  // be used on a class they are in, and the marketplace listing with a
  // discounted Join was the wrong place to land (Liam, 6 Dec 2026).
  useEffect(() => {
    if (!couponCode || !group?.enrolled || profile?.role !== 'student') return;
    clearCoupon();
    router.replace(`/student/classes/${groupId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [couponCode, group?.enrolled, profile?.role, groupId, router]);

  // A parent opening a coupon link belongs on the parent's class page, which
  // enrols a child and carries the coupon to checkout.
  useEffect(() => {
    if (profileLoading || profile?.role !== 'parent' || !groupId || !couponCode) return;
    router.replace(`/parent/classes/${groupId}?coupon=${encodeURIComponent(couponCode)}`);
  }, [profileLoading, profile?.role, groupId, couponCode, router]);

  // Wait for the profile before fetching: the linked-parent lookup below needs
  // profile.id, and firing while it is still null used to silently skip it.
  useEffect(() => {
    if (!groupId || profileLoading) return;
    fetchGroup(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, profile?.id, profileLoading]);

  // `countAsView` is passed only by the mount effect. The reload after a
  // successful join must not count as browsing a class you have just joined.
  async function fetchGroup(countAsView = false) {
    try {
      const mapped = await fetchClassDetail(groupId, { countAsView });
      if (!mapped) { setLoading(false); return; }
      setGroup(mapped);

      // Check if student has a linked parent account
      if (profile?.id) {
        const { data: parentLink } = await supabase
          .from('parent_child_links')
          .select('parent_id')
          .eq('child_id', profile.id)
          .maybeSingle();
        setHasLinkedParent(!!parentLink);
      }

      // Whether this student may enrol themselves is a server question — the
      // setting lives on the parent/child link, not the profile, and a spend
      // ceiling can force approval on even with self-pay enabled.
      await loadParentGate();
    } catch (err) {
      console.error('[ExploreClassDetail]', err);
    } finally {
      setLoading(false);
    }
  }

  async function loadParentGate() {
    try {
      const res = await fetch(`/api/student/class-requests?groupId=${groupId}`, { cache: 'no-store' });
      if (!res.ok) return;
      setParentGate((await res.json()) as ParentGate);
    } catch {
      // Non-fatal. The join routes re-check the gate, so the worst case is a
      // student who presses the old button and is told to ask their parent.
    }
  }

  const v2 = isNewUiEnabled();

  // The join, as both the old and new screens start it: signed-out visitors
  // go to log in first (the page itself is public for QR codes and shared
  // links), everyone else opens the join flow.
  const startJoin = () => {
    if (!profile?.id) {
      // The coupon rides along in the redirect (and is remembered locally).
      const back = `/student/explore/${groupId}${couponCode ? `?coupon=${encodeURIComponent(couponCode)}` : ''}`;
      router.push(`/login?redirect=${encodeURIComponent(back)}`);
      return;
    }
    setStep('join');
  };

  if (v2 && (loading || profileLoading)) {
    return (
      <StudentV2Shell width="wide">
        <div className="flex flex-col gap-ds-card" aria-busy>
          <div className="h-[120px] animate-pulse rounded-ds-card bg-surface-sunken md:h-[200px]" />
          <div className="h-[40px] w-2/3 animate-pulse rounded-ds-sm bg-surface-sunken" />
          <div className="h-[240px] animate-pulse rounded-ds-card bg-surface-sunken" />
        </div>
      </StudentV2Shell>
    );
  }

  if (v2 && !group) {
    return (
      <StudentV2Shell>
        <div className="flex flex-col items-start gap-ds-3">
          <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Class not found</h1>
          <p className="m-0 text-[15px] text-ink-muted">It may have been archived, or the link is wrong.</p>
          <Link href="/student/find-tutors" className="ds-link text-[15px] font-extrabold text-brand-edge">
            Back to Explore
          </Link>
        </div>
      </StudentV2Shell>
    );
  }

  if (loading || profileLoading) {
    return <div className="flex justify-center py-32"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand" /></div>;
  }

  if (!group) {
    return (
      <div className="max-w-md mx-auto text-center py-20">
        <h1 className="text-2xl font-bold text-ink">Class not found</h1>
        <Link href="/student/find-tutors" className="mt-4 inline-block text-brand-deep font-semibold">← Back to explore</Link>
      </div>
    );
  }

  if (v2) {
    // The join step is a design-system Sheet. Same calls, same outcomes, same
    // reload-on-success as the old <Modal><JoinFlow/></Modal> below.
    return (
      <StudentV2Shell
        width="wide"
        title={group.name}
        bottomBar={
          <StudentClassJoinBar
            group={group}
            parentGate={parentGate}
            onJoin={startJoin}
            quote={couponCode ? couponQuote : null}
          />
        }
      >
        {couponCode && couponQuote ? (
          <div className="mb-ds-4 flex flex-col gap-ds-2">
            <CouponPriceNote quote={couponQuote} />
          </div>
        ) : null}
        <StudentClassDetailV2
          group={group}
          parentGate={parentGate}
          onJoin={startJoin}
          quote={couponCode ? couponQuote : null}
        />
        <StudentJoinSheet
          group={group}
          step={step}
          onClose={() => setStep('detail')}
          onSuccess={(s) => {
            setStep(s);
            // A used coupon is not offered again on this device.
            if (s === 'joined') clearCoupon();
            void fetchGroup();
          }}
          profile={profile}
          parentGate={parentGate}
          couponCode={couponCode}
          onCouponRejected={clearCoupon}
        />
      </StudentV2Shell>
    );
  }

  return (
    <>
      {couponCode && couponQuote ? (
        <div className="mx-auto max-w-3xl px-4 pt-4">
          <CouponPriceNote quote={couponQuote} />
        </div>
      ) : null}
      <Detail
        group={group}
        parentGate={parentGate}
        // The page itself is public so a QR code or shared link opens for
        // anyone. Joining is where an account becomes necessary: startJoin
        // sends them to sign in (carrying the coupon) and back to this class.
        onJoin={startJoin}
      />
      {step !== 'detail' && (
        <Modal onClose={() => setStep('detail')}>
          {step === 'join' && (
            <JoinFlow
              group={group}
              onBack={() => setStep('detail')}
              // Re-read membership so dismissing the modal leaves the CTA showing
              // "Open class" / "Request pending" rather than the stale join label.
              onSuccess={(s) => {
                setStep(s);
                // A used coupon is not offered again on this device.
                if (s === 'joined') clearCoupon();
                void fetchGroup();
              }}
              profile={profile}
              hasLinkedParent={hasLinkedParent}
              parentGate={parentGate}
              couponCode={couponCode}
              onCouponRejected={clearCoupon}
            />
          )}
          {step === 'joined' && <JoinedScreen group={group} kind="enrolled" />}
          {step === 'awaiting-approval' && <JoinedScreen group={group} kind="awaiting-approval" />}
          {step === 'awaiting-parent' && <JoinedScreen group={group} kind="awaiting-parent" />}
          {step === 'cash-held' && <JoinedScreen group={group} kind="cash-held" />}
        </Modal>
      )}
    </>
  );
}

