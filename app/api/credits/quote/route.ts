// GET /api/credits/quote?groupId=…&scenario=B|C[&amount=…][&coupon=CODE][&childId=UUID]
// What credits would do for a purchase, before it starts — for the "Use
// credits" controls on the class page.
//
//   B  one month with credits: exact. Priced as checkout prices it (13 Dec):
//      the class promotion, the student's scholarship and a supplied coupon
//      (lib/promotions/resolve), the same resolver createCreditMonthCheckout
//      uses — so a 33%-off TT$120 class quotes TT$80 of credits, not 120.
//      childId: a parent buying for their linked child (the child's
//      scholarship applies; proved through parent_child_links).
//   C  first month of a subscription: an ESTIMATE on the class's list price.
//      The checkout re-quotes against the promotion it actually applies, and
//      the checkout page shows the exact figures before anything is charged.
//
// Always the caller's own wallet: a parent buying for a child spends their own.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { getCreditSettings } from '@/lib/credits/settings';
import { creditAccountGuard } from '@/lib/credits/guard';
import { getWallet } from '@/lib/credits/wallet';
import { quoteCredits } from '@/lib/credits/quote';
import { creditMonthPrice } from '@/lib/credits/creditMonthCheckout';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const supabase = await getServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const groupId = req.nextUrl.searchParams.get('groupId');
  const scenario = req.nextUrl.searchParams.get('scenario') === 'C' ? 'C' : 'B';
  const amount = Number(req.nextUrl.searchParams.get('amount'));
  if (!groupId) return NextResponse.json({ error: 'groupId is required' }, { status: 400 });

  const admin = getServiceClient();
  const settings = await getCreditSettings(admin);
  if (!settings) return NextResponse.json({ available: false });

  const guard = await creditAccountGuard(admin, user.id);
  if (!guard.ok) return NextResponse.json({ available: false, reason: guard.body.reason ?? null });

  const { data: group } = await admin
    .from('groups')
    .select('id, price_monthly')
    .eq('id', groupId)
    .maybeSingle();
  const listPrice = Number(group?.price_monthly ?? 0);
  if (!group || !(listPrice > 0)) return NextResponse.json({ available: false, reason: 'not_paid_class' });

  // Whose discounts apply: the signed-in student, or a parent's linked child.
  let studentId = user.id;
  const childId = req.nextUrl.searchParams.get('childId');
  if (childId) {
    if (!UUID_RE.test(childId)) return NextResponse.json({ error: 'Not your child' }, { status: 403 });
    const { data: link } = await admin
      .from('parent_child_links')
      .select('child_id')
      .eq('parent_id', user.id)
      .eq('child_id', childId)
      .maybeSingle();
    if (!link) return NextResponse.json({ error: 'Not your child' }, { status: 403 });
    studentId = childId;
  }

  // Scenario B is the month createCreditMonthCheckout will sell: its price.
  // C stays the list-price estimate it always was.
  const base =
    scenario === 'B'
      ? (
          await creditMonthPrice(admin, {
            groupId,
            studentId,
            priceMonthly: listPrice,
            couponCode: req.nextUrl.searchParams.get('coupon'),
          })
        ).price
      : listPrice;
  if (!(base > 0)) return NextResponse.json({ available: false, reason: 'free_for_you' });

  const wallet = await getWallet(admin, user.id);
  const quote = quoteCredits({
    scenario,
    baseTtd: base,
    balanceTtd: wallet?.available ?? 0,
    requestedTtd: amount > 0 ? amount : null,
    minCashChargeTtd: settings.min_cash_charge_ttd,
  });

  return NextResponse.json({
    available: true,
    estimate: scenario === 'C',
    base_price: base,
    list_price: listPrice,
    balance: wallet?.available ?? 0,
    pending: wallet?.pending ?? 0,
    quote,
  });
}
