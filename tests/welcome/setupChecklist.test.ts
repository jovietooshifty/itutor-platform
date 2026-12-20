import { describe, expect, it } from 'vitest';
import { computeTutorSetup } from '@/lib/tutor/setupChecklist';

function db(profile: any, account: any) {
  const q = (result: any) => {
    const o: any = { select: () => o, eq: () => o, is: () => o, maybeSingle: async () => result, then: (f: any) => Promise.resolve(result).then(f) };
    return o;
  };
  return {
    from: (t: string) =>
      t === 'profiles' ? q({ data: profile }) : t === 'tutor_payout_accounts' ? q({ data: account }) : q({ data: [], count: 0 }),
  };
}

describe('tutor setup: phone and payout address', () => {
  it('phone is open until a real number is saved', async () => {
    expect((await computeTutorSetup(db({ phone_number: null }, null), 't')).done.phone).toBe(false);
    expect((await computeTutorSetup(db({ phone_number: '+18685551234' }, null), 't')).done.phone).toBe(true);
  });

  it('an account without an address stays open and says so', async () => {
    const s = await computeTutorSetup(db({}, { tutor_id: 't', payout_metadata: {} }), 't');
    const item = s.items.find((i) => i.id === 'payouts')!;
    expect(item.done).toBe(false);
    expect(item.title).toBe('Add your payout address');
    expect(item.href).toBe('/tutor/payout-address');
  });

  it('a legacy address string counts, and no account asks for the account first', async () => {
    const withLegacy = await computeTutorSetup(db({}, { tutor_id: 't', payout_metadata: { address: '1 Main St' } }), 't');
    expect(withLegacy.done.payouts).toBe(true);
    const none = await computeTutorSetup(db({}, null), 't');
    expect(none.items.find((i) => i.id === 'payouts')!.title).toBe('Add your payout account');
  });
});
