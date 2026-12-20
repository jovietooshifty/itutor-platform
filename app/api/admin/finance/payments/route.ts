// GET  /api/admin/finance/payments?from&to&student&tutor&class&status&method&currency&hideTest&q[&format=csv]
//      Every student payment, newest first, with totals per currency.
// POST /api/admin/finance/payments  — "Record a student payment" (bank transfer / cash)
//      { studentId, tutorId, className?, amount, currency, receivedOn, method, note? }

import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { logFinanceActivity } from '@/lib/finance/activity';
import {
  type PaymentFilters,
  type PaymentStatus,
  PAY_STATUS_LABEL,
  loadStudentPayments,
  paymentTotals,
  paymentsCsv,
} from '@/lib/finance/studentPayments';
import { recordManualPayment } from '@/lib/finance/manualPayments';
import { addDays } from '@/lib/finance/payouts';
import { errorResponse, isUuid, serviceEnv } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function GET(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const sp = new URL(request.url).searchParams;
  const { today } = serviceEnv();
  const status = sp.get('status') as PaymentStatus | null;
  const currency = sp.get('currency');
  const filters: PaymentFilters = {
    from: isDate(sp.get('from')) ? sp.get('from')! : addDays(today, -90),
    to: isDate(sp.get('to')) ? sp.get('to')! : today,
    studentId: isUuid(sp.get('student')) ? sp.get('student') : null,
    tutorId: isUuid(sp.get('tutor')) ? sp.get('tutor') : null,
    className: sp.get('class')?.slice(0, 80) ?? null,
    status: status && status in PAY_STATUS_LABEL ? status : null,
    method: sp.get('method')?.slice(0, 40) ?? null,
    currency: currency === 'TTD' || currency === 'USD' ? currency : null,
    hideTest: sp.get('hideTest') === '1',
    q: sp.get('q')?.slice(0, 80) ?? null,
  };

  const admin = getServiceClient();
  try {
    const rows = await loadStudentPayments(admin, filters);
    if (sp.get('format') === 'csv') {
      await logFinanceActivity(admin, gate.actor, { action: 'payment.csv_export', after: { rows: rows.length, ...filters } }).catch(() => {});
      return new NextResponse(paymentsCsv(rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="itutor-student-payments-${filters.from}-to-${filters.to}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json({ filters, totals: paymentTotals(rows), rows: rows.slice(0, 2000), truncated: rows.length > 2000 });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const b = await readJson(request);
  if (!isUuid(b?.studentId)) return NextResponse.json({ error: 'Pick a student' }, { status: 400 });
  if (!isUuid(b?.tutorId)) return NextResponse.json({ error: 'Pick a tutor' }, { status: 400 });
  try {
    const r = await recordManualPayment(getServiceClient(), gate.actor, {
      id: randomUUID(),
      today: serviceEnv().today,
      studentId: b.studentId,
      tutorId: b.tutorId,
      className: typeof b.className === 'string' ? b.className.slice(0, 120) : null,
      amount: Number(b.amount),
      currency: b.currency === 'USD' ? 'USD' : 'TTD',
      receivedOn: typeof b.receivedOn === 'string' ? b.receivedOn : '',
      method: typeof b.method === 'string' ? b.method : '',
      note: typeof b.note === 'string' ? b.note.slice(0, 300) : null,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return errorResponse(err);
  }
}
