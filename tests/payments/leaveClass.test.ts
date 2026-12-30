// Leaving a class must stop Stripe billing. Offline: fake Stripe, fake DB.
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------

type Row = Record<string, any>;
const db: Record<string, Row[]> = {};

function builder(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: 'select' | 'update' | 'delete' | 'insert' = 'select';
  let values: any = null;
  let single: 'one' | 'maybe' | null = null;
  const b: any = {
    select: () => b,
    eq: (k: string, v: any) => (filters.push((r) => r[k] === v), b),
    in: (k: string, vs: any[]) => (filters.push((r) => vs.includes(r[k])), b),
    not: (k: string, _op: string, _v: any) => (filters.push((r) => r[k] != null), b),
    update: (v: any) => ((op = 'update'), (values = v), b),
    delete: () => ((op = 'delete'), b),
    insert: (v: any) => ((op = 'insert'), (values = v), b),
    order: () => b,
    limit: () => b,
    maybeSingle: () => ((single = 'maybe'), b),
    single: () => ((single = 'one'), b),
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
  };
  function run() {
    const rows = (db[table] ??= []);
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (op === 'insert') {
      rows.push(...(Array.isArray(values) ? values : [values]));
      return { data: null, error: null };
    }
    if (op === 'update') {
      hit.forEach((r) => Object.assign(r, values));
      return { data: null, error: null };
    }
    if (op === 'delete') {
      db[table] = rows.filter((r) => !hit.includes(r));
      return { data: hit, error: null };
    }
    if (single) return { data: hit[0] ?? null, error: null };
    return { data: hit, error: null };
  }
  return b;
}

const admin = { from: (t: string) => builder(t) };

const stripeState: Record<string, any> = {};
const stripeCalls: string[] = [];
let stripeFails = false;
const fakeStripe = {
  subscriptions: {
    retrieve: async (id: string) => {
      stripeCalls.push(`retrieve ${id}`);
      if (stripeFails) throw new Error('Stripe is unavailable');
      if (!stripeState[id]) throw Object.assign(new Error(`No such subscription: '${id}'`), { code: 'resource_missing' });
      return { ...stripeState[id] };
    },
    cancel: async (id: string) => {
      stripeCalls.push(`cancel ${id}`);
      if (stripeFails) throw new Error('Stripe is unavailable');
      if (stripeState[id].status === 'canceled') throw new Error('This subscription is already canceled.');
      stripeState[id] = { ...stripeState[id], status: 'canceled' };
      return { ...stripeState[id] };
    },
    update: async (id: string, p: any) => {
      stripeCalls.push(`update ${id} ${JSON.stringify(p)}`);
      if (stripeFails) throw new Error('Stripe is unavailable');
      const end = stripeState[id].items.data[0].current_period_end;
      stripeState[id] = { ...stripeState[id], cancel_at: p.cancel_at === 'min_period_end' ? end : p.cancel_at };
      return { ...stripeState[id] };
    },
  },
};

vi.mock('@/lib/supabase/server', () => ({
  getServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: actingUser, email: 'x@example.com' } }, error: null }) } }),
  getServiceClient: () => admin,
}));
vi.mock('@/lib/payments/stripeClient', () => ({ getStripeClient: () => fakeStripe }));
vi.mock('@/lib/auth/groupAccess', () => ({
  resolveGroupActor: async () => ({ actingAsTutor: actingUser === TUTOR }),
  auditAdminOverride: async () => {},
}));
vi.mock('@/lib/server/classRequestNotify', () => ({
  notifyParentsChildLeftClass: async () => {},
  notifyStudentTutorApprovedJoin: async () => {},
}));
vi.mock('@/lib/services/waitlistService', () => ({ promoteNextFromWaitlist: async () => {} }));
vi.mock('@/lib/payments/courseFeeRefund', () => ({ refundCourseFee: async () => ({}) }));
vi.mock('@/lib/analytics/track', () => ({ trackForUser: async () => {} }));
vi.mock('@/lib/customerio/sync', () => ({ syncProfileNow: async () => {} }));

const STUDENT = 'student-1';
const TUTOR = 'tutor-1';
let actingUser = STUDENT;
const GROUP = 'group-1';
const SUB = 'sub_live_1';
const PERIOD_END = 1_798_000_000;
const SIGNUP_CANCEL_AT_2028 = 1_830_000_000;

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  for (const k of Object.keys(stripeState)) delete stripeState[k];
  stripeCalls.length = 0;
  stripeFails = false;
  actingUser = STUDENT;
  db.group_removals = [];
  db.subscription_payments = [];
  db.groups = [{ id: GROUP, tutor_id: 'tutor-1', name: 'CSEC Maths' }];
  db.group_members = [{ group_id: GROUP, user_id: STUDENT, status: 'approved' }];
  db.group_enrollments = [
    {
      id: 'enr-1',
      group_id: GROUP,
      student_id: STUDENT,
      enrollment_type: 'SUBSCRIPTION',
      status: 'ACTIVE',
      current_period_end: new Date(PERIOD_END * 1000).toISOString(),
      cancel_at_period_end: false,
      billing_provider: 'stripe',
      stripe_subscription_id: SUB,
    },
  ];
  db.notifications = [];
  // The real case: active, with a cancel_at in 2028 set at signup.
  stripeState[SUB] = {
    id: SUB,
    status: 'active',
    cancel_at: SIGNUP_CANCEL_AT_2028,
    cancel_at_period_end: false,
    pause_collection: null,
    items: { data: [{ current_period_end: PERIOD_END }] },
  };
});

async function leave(immediate: boolean) {
  const { DELETE } = await import('@/app/api/groups/[groupId]/members/[userId]/route');
  const req = new Request(`http://x/api/groups/${GROUP}/members/${STUDENT}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ immediate }),
  });
  const res = await DELETE(req as any, { params: Promise.resolve({ groupId: GROUP, userId: STUDENT }) } as any);
  return { status: res.status, body: await res.json() };
}

// ---------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------

describe('leaving a class stops Stripe billing', () => {
  it('"Leave class now" cancels the Stripe subscription, then removes the student', async () => {
    const r = await leave(true);
    expect(r.status).toBe(200);
    expect(stripeCalls).toContain(`cancel ${SUB}`);
    expect(stripeState[SUB].status).toBe('canceled');
    expect(db.group_enrollments[0]).toMatchObject({ status: 'CANCELLED' });
    expect(db.group_members).toHaveLength(0);
  });

  it('"Stop payments" moves the cancellation from 2028 to the end of the paid period', async () => {
    const r = await leave(false);
    expect(r.status).toBe(200);
    expect(stripeState[SUB].cancel_at).toBe(PERIOD_END);
    expect(stripeCalls.some((c) => c.includes('"cancel_at":"min_period_end"'))).toBe(true);
    expect(db.group_enrollments[0]).toMatchObject({ status: 'ACTIVE', cancel_at_period_end: true });
  });

  it('when Stripe fails: error, and nothing in our database changes, so the student can retry', async () => {
    stripeFails = true;
    const r = await leave(true);
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/could not cancel your payments/i);
    expect(db.group_enrollments[0]).toMatchObject({ status: 'ACTIVE', cancel_at_period_end: false });
    expect(db.group_members).toHaveLength(1);
    expect(db.notifications).toHaveLength(0);

    // Retry once Stripe is back: one action is enough.
    stripeFails = false;
    const again = await leave(true);
    expect(again.status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });

  it('also stops a subscription left running on an enrolment already marked cancelled', async () => {
    db.group_enrollments[0].status = 'CANCELLED'; // left before this fix
    const r = await leave(true);
    expect(r.status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });

  it('a subscription Stripe already ended is not touched again', async () => {
    stripeState[SUB].status = 'canceled';
    const r = await leave(true);
    expect(r.status).toBe(200);
    expect(stripeCalls).toEqual([`retrieve ${SUB}`]);
  });
});

describe('edge cases', () => {
  it('a class with no subscription: leaves without calling Stripe', async () => {
    db.group_enrollments = [];
    const r = await leave(true);
    expect(r.status).toBe(200);
    expect(stripeCalls).toEqual([]);
    expect(db.group_members).toHaveLength(0);
    expect(db.notifications).toHaveLength(1);
  });

  it('the request sent twice (Leave class now): both succeed, notices sent once', async () => {
    expect((await leave(true)).status).toBe(200);
    const second = await leave(true);
    expect(second.status).toBe(200);
    expect(second.body.already_left).toBe(true);
    expect(db.notifications).toHaveLength(1);
  });

  it('the request sent twice (Stop payments): both succeed, notices sent once', async () => {
    expect((await leave(false)).status).toBe(200);
    expect((await leave(false)).status).toBe(200);
    expect(stripeState[SUB].cancel_at).toBe(PERIOD_END);
    expect(db.notifications).toHaveLength(1);
  });

  it('two requests at once: the second finds Stripe already cancelled and still succeeds', async () => {
    const { stopSubscriptionBilling } = await import('@/lib/payments/leaveClassBilling');
    let n = 0;
    const racing = {
      subscriptions: {
        // The second request read "active", then the first one cancelled it.
        retrieve: async () => (n++ === 0 ? { ...stripeState[SUB] } : { ...stripeState[SUB], status: 'canceled' }),
        cancel: async () => {
          throw new Error('This subscription is already canceled.');
        },
        update: async () => ({}),
      },
    } as any;
    const r = await stopSubscriptionBilling(racing, SUB, 'now');
    expect(r).toMatchObject({ ok: true, alreadyStopped: true });
  });

  it('an incomplete subscription (first payment never made) is cancelled outright', async () => {
    stripeState[SUB].status = 'incomplete';
    const r = await leave(false);
    expect(r.status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });

  it('a subscription id Stripe does not know cannot charge: the student can still leave', async () => {
    delete stripeState[SUB];
    const r = await leave(true);
    expect(r.status).toBe(200);
    expect(db.group_enrollments[0].status).toBe('CANCELLED');
  });
});

async function removeByTutor() {
  actingUser = TUTOR;
  const { DELETE } = await import('@/app/api/groups/[groupId]/members/[userId]/route');
  const req = new Request(`http://x/api/groups/${GROUP}/members/${STUDENT}`, { method: 'DELETE' });
  const res = await DELETE(req as any, { params: Promise.resolve({ groupId: GROUP, userId: STUDENT }) } as any);
  return { status: res.status, body: await res.json() };
}

describe('a tutor removing a student stops Stripe billing', () => {
  it('cancels the Stripe subscription now, then cancels the enrolment and removes the member', async () => {
    const r = await removeByTutor();
    expect(r.status).toBe(200);
    expect(stripeCalls).toContain(`cancel ${SUB}`);
    expect(stripeState[SUB].status).toBe('canceled');
    expect(db.group_enrollments[0]).toMatchObject({ status: 'CANCELLED' });
    expect(db.group_members[0]).toMatchObject({ status: 'removed' });
  });

  it('when Stripe fails: error for the tutor, and nothing changes, so they can retry', async () => {
    stripeFails = true;
    const r = await removeByTutor();
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/could not cancel this student's payments/i);
    expect(db.group_enrollments[0]).toMatchObject({ status: 'ACTIVE' });
    expect(db.group_members[0]).toMatchObject({ status: 'approved' });
    expect(db.group_removals).toHaveLength(0);
    expect(db.notifications).toHaveLength(0);

    stripeFails = false;
    expect((await removeByTutor()).status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });

  it('removing twice is safe', async () => {
    expect((await removeByTutor()).status).toBe(200);
    expect((await removeByTutor()).status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });

  it('also cancels for a suspended student', async () => {
    db.group_enrollments[0].status = 'SUSPENDED';
    expect((await removeByTutor()).status).toBe(200);
    expect(stripeState[SUB].status).toBe('canceled');
  });
});

// ---------------------------------------------------------------------
// The helper
// ---------------------------------------------------------------------

describe('stopSubscriptionBilling', () => {
  it('reports failure when Stripe does not confirm', async () => {
    const { stopSubscriptionBilling } = await import('@/lib/payments/leaveClassBilling');
    const liar = {
      subscriptions: {
        retrieve: async () => ({ ...stripeState[SUB] }),
        cancel: async () => ({ ...stripeState[SUB], status: 'active' }),
        update: async () => ({ ...stripeState[SUB] }),
      },
    } as any;
    expect((await stopSubscriptionBilling(liar, SUB, 'now')).ok).toBe(false);
    expect((await stopSubscriptionBilling(liar, SUB, 'period_end')).ok).toBe(false);
  });

  it('a 2028 cancel_at from signup does not count as stopped', async () => {
    const { billingStopped } = await import('@/lib/payments/leaveClassBilling');
    expect(billingStopped(stripeState[SUB])).toBe(false);
    expect(billingStopped({ ...stripeState[SUB], cancel_at: PERIOD_END })).toBe(true);
    expect(billingStopped({ ...stripeState[SUB], status: 'canceled' })).toBe(true);
  });
});
