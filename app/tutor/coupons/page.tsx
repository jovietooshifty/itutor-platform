import { redirect } from 'next/navigation';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import TutorCouponsV2 from '@/components/tutor/v2/TutorCouponsV2';

/**
 * Coupons & promotions (new UI): class coupons with a share link, one-student
 * scholarships, and whole-class promotions for a set time. Replaces the
 * Promotions tab of My Business, which the old UI keeps.
 */
export default function TutorCouponsPage() {
  if (!isNewUiEnabled()) redirect('/tutor/business?tab=promotions');
  return <TutorCouponsV2 />;
}
