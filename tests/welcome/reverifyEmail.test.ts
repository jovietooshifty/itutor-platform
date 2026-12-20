import { describe, expect, it, vi, beforeEach } from 'vitest';

const send = vi.fn();
vi.mock('@/lib/services/emailService', () => ({ sendEmail: (...a: unknown[]) => send(...a) }));

import { buildReverifyEmail, sendReverificationEmails } from '@/lib/verificationV2/reverifyEmail';

function db(rows: any[] | null, error: unknown = null) {
  return { from: () => ({ select: () => ({ in: async () => ({ data: rows, error }) }) }) } as any;
}

describe('reverify email', () => {
  beforeEach(() => send.mockReset());

  it('says it is not a rejection and links to verification', () => {
    const { html, text } = buildReverifyEmail('Asha');
    expect(text).toContain('not a rejection');
    expect(html).toContain('/tutor/verification-v2');
    expect(text).toContain('Hi Asha');
  });

  it('always forces Customer.io', async () => {
    send.mockResolvedValue({ success: true, messageId: 'x' });
    const r = await sendReverificationEmails(db([{ id: '1', email: 'a@b.co', full_name: 'Asha Ram' }]), ['1']);
    expect(send.mock.calls[0][0].provider).toBe('customerio');
    expect(r.sent).toBe(1);
  });

  it('counts a suppressed send and a missing address as skipped, a failure as failed', async () => {
    send.mockResolvedValueOnce({ success: true, messageId: 'suppressed' }).mockResolvedValueOnce({ success: false, error: 'nope' });
    const r = await sendReverificationEmails(
      db([{ id: '1', email: 'a@b.co' }, { id: '2', email: null }, { id: '3', email: 'c@d.co' }]),
      ['1', '2', '3']
    );
    expect(r).toEqual({ sent: 0, skipped: 2, failed: [{ tutorId: '3', error: 'nope' }] });
  });

  it('sends nothing for nobody, and reports a read failure', async () => {
    expect((await sendReverificationEmails(db([]), [])).sent).toBe(0);
    const r = await sendReverificationEmails(db(null, { message: 'x' }), ['1']);
    expect(r.failed[0].tutorId).toBe('*');
    expect(send).not.toHaveBeenCalled();
  });
});
