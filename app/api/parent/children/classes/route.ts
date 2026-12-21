// GET /api/parent/children/classes — every linked child's current classes.
//
// One list, one definition (lib/server/parentChildClasses). Home's class list,
// Classes › Upcoming and the child page all count from this rule, so the same
// child can no longer be "6 classes" on one screen and "2" on the next. Free
// classes are included: they have no billing row, which is why the billing
// feed alone never showed them.

import { NextResponse } from 'next/server';
import { ParentAccessError, requireParentContext } from '@/lib/server/parentAccess';
import { loadChildClasses } from '@/lib/server/parentChildClasses';
import { listAwaitingPayment } from '@/lib/server/awaitingPayment';
import { isTestClassName } from '@/lib/parent/testClass';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { admin, parentProfile } = await requireParentContext();

    const { data: links } = await admin
      .from('parent_child_links')
      .select('child_id')
      .eq('parent_id', parentProfile.id);
    const childIds = ((links ?? []) as Array<{ child_id: string }>).map((l) => l.child_id);
    if (childIds.length === 0) return NextResponse.json({ classes: [] });

    const { data: profiles } = await admin
      .from('profiles')
      .select('id, full_name, display_name')
      .in('id', childIds);
    const childName = new Map(
      ((profiles ?? []) as Array<{ id: string; full_name: string | null; display_name: string | null }>).map((p) => [
        p.id,
        p.display_name || p.full_name || 'Child',
      ])
    );

    const [byChild, awaiting] = await Promise.all([
      loadChildClasses(admin, childIds),
      // A PAID class the tutor approved and nobody has paid for yet. The shared
      // rule counts its roster row ('approved') as a class the child is in, so
      // Home and Classes listed it as a "Free" class the child had — beside the
      // card asking the parent to pay for it (13 Dec 2026, P3). It is flagged
      // here, from the same reader that feeds that card, so the screens can
      // say "Awaiting payment" instead. Not fatal: no flag, old behaviour.
      listAwaitingPayment(admin, childIds).catch(() => []),
    ]);
    const unpaid = new Set(awaiting.map((a) => `${a.studentId}:${a.groupId}`));
    const classes = childIds.flatMap((id) =>
      (byChild.get(id) ?? [])
        // Internal "[TEST] …" classes are not shown to parents.
        .filter((c) => !isTestClassName(c.className))
        .map((c) => ({
          ...c,
          childName: childName.get(id) ?? 'Child',
          awaitingPayment: unpaid.has(`${id}:${c.groupId}`),
        }))
    );

    return NextResponse.json({ classes });
  } catch (err) {
    if (err instanceof ParentAccessError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[GET /api/parent/children/classes]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
