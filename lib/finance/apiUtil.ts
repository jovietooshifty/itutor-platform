// Small helpers shared by the /api/admin/finance routes. Server only.

import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { toTtDate } from './commission';
import { PayoutError } from './payouts';
import type { ServiceEnv } from './payoutService';

export function serviceEnv(): ServiceEnv {
  return { today: toTtDate(Date.now()), newId: randomUUID };
}

/** PayoutError (and similar) messages are for the admin; anything else is a 500. */
export function errorResponse(err: unknown) {
  if (err instanceof PayoutError || (err as any)?.name === 'RefundError') {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
  console.error('[finance] request failed:', err);
  return NextResponse.json({ error: (err as Error)?.message || 'Something went wrong' }, { status: 500 });
}

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
