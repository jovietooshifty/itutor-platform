import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/customerio/sync', () => ({ removeCustomer: vi.fn() }));
vi.mock('@/lib/auth/appleTokens', () => ({ revokeAppleTokens: vi.fn() }));
vi.mock('@/lib/verificationV2/accountDeletion', () => ({ cleanupVerificationDataForAccountDeletion: vi.fn() }));

import { closeAccountKeepingRecords, outstandingObligation, removeUserFiles } from '@/lib/account/closeAccount';

const USER = '11111111-1111-4111-8111-111111111111';

/** A stand-in database that records what would be written, and can refuse a step. */
function fakeDb(opts: { rows?: Record<string, unknown[]>; paying?: string[]; refuse?: string; files?: Record<string, Array<{ name: string; id: string | null }>> } = {}) {
  const writes: string[] = [];
  const removed: string[] = [];
  const query = (table: string) => {
    let op = 'select';
    const builder: any = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') {
            if (op !== 'select') writes.push(`${op} ${table}`);
            const error = opts.refuse === `${op} ${table}` ? { code: 'P0001', message: 'class_has_paying_students' } : null;
            const data = op === 'select' ? opts.rows?.[table] ?? [] : null;
            return (resolve: (v: unknown) => void) => resolve({ data, error });
          }
          if (prop === 'delete' || prop === 'update') return () => ((op = prop), builder);
          return () => builder;
        },
      }
    );
    return builder;
  };
  const db: any = {
    from: query,
    rpc: async () => ({ data: opts.paying ?? [], error: null }),
    storage: {
      from: (bucket: string) => ({
        list: async (folder: string) => ({ data: opts.files?.[`${bucket}:${folder}`] ?? [], error: null }),
        remove: async (paths: string[]) => (removed.push(...paths.map((p) => `${bucket}:${p}`)), { error: null }),
      }),
    },
    auth: { admin: { deleteUser: async () => (writes.push('delete sign-in'), { error: null }) } },
  };
  return { db, writes, removed };
}

describe('outstandingObligation', () => {
  it('blocks a tutor whose class the database would refuse to archive', async () => {
    const { db } = fakeDb({ rows: { groups: [{ id: 'g1', archived_at: null }] }, paying: ['g1'] });
    expect(await outstandingObligation(db, USER)).toMatch(/still paying/);
  });

  it('lets an account with nothing owed through', async () => {
    const { db } = fakeDb();
    expect(await outstandingObligation(db, USER)).toBeNull();
  });
});

describe('closeAccountKeepingRecords', () => {
  it('erases nothing when the database refuses to archive a class', async () => {
    const { db, writes, removed } = fakeDb({
      refuse: 'update groups',
      files: { [`avatars:${USER}`]: [{ name: 'avatar.jpg', id: 'a' }] },
    });
    await expect(closeAccountKeepingRecords(db, USER)).rejects.toThrow(/groups/);
    expect(writes).toEqual(['update groups']);
    expect(removed).toEqual([]);
  });

  it('removes files in nested folders, then the sign-in last', async () => {
    const { db, writes, removed } = fakeDb({
      files: {
        [`avatars:${USER}`]: [{ name: 'avatar.jpg', id: 'a' }, { name: 'groups', id: null }],
        [`avatars:${USER}/groups`]: [{ name: 'cover.jpg', id: 'b' }],
      },
      rows: { lesson_submissions: [{ files: [{ path: `l/p/${USER}/work.pdf` }, { path: 'l/p/someone-else/work.pdf' }] }] },
    });
    await closeAccountKeepingRecords(db, USER);
    expect(removed).toEqual([`avatars:${USER}/avatar.jpg`, `avatars:${USER}/groups/cover.jpg`, `submissions:l/p/${USER}/work.pdf`]);
    expect(writes.at(-1)).toBe('delete sign-in');
    expect(writes).toContain('update profiles');
  });
});

describe('removeUserFiles', () => {
  it('refuses an id that is not a user id, which would reach other people’s files', async () => {
    const { db, removed } = fakeDb({ files: { 'avatars:': [{ name: 'someone.jpg', id: 'a' }] } });
    await removeUserFiles(db, '');
    expect(removed).toEqual([]);
  });
});
