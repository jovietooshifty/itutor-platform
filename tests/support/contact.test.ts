import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  recent: 0,
  saveError: null as null | { message: string },
  inserted: [] as any[],
  resendSend: vi.fn(async () => ({ data: { id: 'msg_1' }, error: null })),
}));

vi.mock('resend', () => ({ Resend: class { emails = { send: h.resendSend }; } }));
vi.mock('@/lib/supabase/server', () => ({
  getServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
  getServiceClient: () => ({
    from: (table: string) => {
      const api: any = {
        select: () => api,
        eq: () => api,
        gte: async () => ({ count: h.recent }),
        maybeSingle: async () => ({ data: { role: 'tutor' } }),
        insert: async (row: any) => {
          h.inserted.push({ table, row });
          return { error: h.saveError };
        },
      };
      return api;
    },
  }),
}));

import { POST } from '@/app/api/support/contact/route';

const fetchMock = vi.fn();
const post = (body: unknown) =>
  POST(new Request('http://test/api/support/contact', { method: 'POST', body: JSON.stringify(body) }) as any);
const good = { name: 'Ann Lee', email: 'ann@customer.example', issue: 'My ID upload fails.' };
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

beforeEach(() => {
  h.user = { id: 'u1', email: 'ann@customer.example' };
  h.recent = 0;
  h.saveError = null;
  h.inserted.length = 0;
  h.resendSend.mockClear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ delivery_id: 'd1' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('EMAIL_ALLOWLIST', '');
  vi.stubEnv('EMAIL_PROVIDER', 'customerio');
  vi.stubEnv('CUSTOMERIO_APP_API_KEY', 'test-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('contact support form', () => {
  it('emails support@ with the sender as Reply-To and saves a copy', async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    const mail = sentBody();
    expect(mail.to).toBe('support@myitutor.com');
    expect(mail.reply_to).toBe('ann@customer.example');
    expect(mail.subject).toBe('Support request from Ann Lee');
    expect(mail.body).toContain('My ID upload fails.');
    expect(mail.body_plain).toContain('My ID upload fails.');
    expect(h.inserted).toHaveLength(1);
    // The columns the live table has.
    expect(Object.keys(h.inserted[0].row).sort()).toEqual(['email', 'message', 'request_type']);
    expect(h.inserted[0].row.request_type).toBe('other');
  });

  it('escapes what was typed, and ignores a user id or role from the request', async () => {
    await post({ ...good, name: '<img src=x>\nBcc: a', issue: '<script>alert(1)</script>', userId: 'someone-else', userRole: 'admin' });
    const mail = sentBody();
    expect(mail.body).not.toContain('<script>alert(1)');
    expect(mail.body).not.toContain('<img src=x>');
    expect(mail.subject).not.toContain('\n');
    expect(mail.body_plain).not.toContain('someone-else');
    expect(mail.body_plain).toContain('Role: tutor');
  });

  it('says it failed when the email does not go, and still keeps the copy', async () => {
    fetchMock.mockResolvedValue(new Response('bad key', { status: 401 }));
    const res = await post(good);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('support@myitutor.com');
    expect(h.inserted).toHaveLength(1);
  });

  it('still sends when saving the copy fails', async () => {
    h.saveError = { message: 'no such column' };
    expect((await post(good)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes Reply-To to Resend as well', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'resend');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    expect((await post(good)).status).toBe(200);
    expect(h.resendSend).toHaveBeenCalledWith(expect.objectContaining({ replyTo: 'ann@customer.example' }));
  });

  it.each([
    ['signed out', () => { h.user = null; }, good, 401],
    ['sixth message in an hour', () => { h.recent = 5; }, good, 429],
    ['no message', () => {}, { ...good, issue: '  ' }, 400],
    ['two reply addresses', () => {}, { ...good, email: 'a@b.co,c@d.co' }, 400],
    ['message too long', () => {}, { ...good, issue: 'x'.repeat(5001) }, 400],
  ])('refuses: %s', async (_label, arrange, body, status) => {
    arrange();
    expect((await post(body)).status).toBe(status);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.inserted).toHaveLength(0);
  });
});
