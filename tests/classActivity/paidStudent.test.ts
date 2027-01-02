import { describe, expect, it } from 'vitest';
import { runClassActivity } from '@/lib/server/classActivity';

const NOW = new Date('2027-03-01T17:00:00Z');
const OLD = '2027-01-01T00:00:00Z';

/** Enough of the Supabase client for a dry run: every query on a table returns its rows. */
function fakeDb(tables: Record<string, any[]>) {
  const query = (rows: any[]) => {
    const q: any = {
      then: (resolve: any) => resolve({ data: rows, error: null }),
      range: () => q,
    };
    for (const m of ['select', 'is', 'in', 'eq', 'gte', 'order']) q[m] = () => q;
    return q;
  };
  return {
    from: (table: string) => query(tables[table] ?? []),
    rpc: async () => ({ data: [], error: null }),
  } as any;
}

const group = (price: number) => ({
  id: 'g1', name: 'Maths', tutor_id: 't1', created_at: OLD, status: 'PUBLISHED',
  pricing_model: 'MONTHLY', price_monthly: price,
});
const student = { id: 'm1', group_id: 'g1', status: 'approved' };

describe('keep-active rules and students who are not paying', () => {
  it('does not warn an idle paid class that has a student', async () => {
    const r = await runClassActivity(fakeDb({ groups: [group(200)], group_members: [student] }), NOW);
    expect(r.notices).toEqual([]);
  });

  it('drops an inactivity warning already running on such a class', async () => {
    const state = { group_id: 'g1', warning_rule: 'inactive', warned_at: '2027-02-01T17:00:00Z', reminded_at: '2027-02-04T17:00:00Z' };
    const r = await runClassActivity(
      fakeDb({ groups: [group(200)], group_members: [student], class_activity_state: [state] }),
      NOW
    );
    expect(r.archived).toEqual([]);
    expect(r.cleared).toHaveLength(1);
  });

  it('still warns an idle paid class with no students', async () => {
    const r = await runClassActivity(fakeDb({ groups: [group(200)] }), NOW);
    expect(r.notices.map((n) => n.rule)).toEqual(['no_students']);
  });

  it('still warns an idle free class that has a student', async () => {
    const r = await runClassActivity(fakeDb({ groups: [group(0)], group_members: [student] }), NOW);
    expect(r.notices.map((n) => n.rule)).toEqual(['inactive']);
  });
});
