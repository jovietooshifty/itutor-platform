import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertTeamOfReport } from '@/lib/moderation/reportAlert';
import { sendEmail } from '@/lib/services/emailService';

vi.mock('@/lib/services/emailService', () => ({ sendEmail: vi.fn() }));

const send = vi.mocked(sendEmail);
const report = { kind: 'class post' as const, reason: 'harassment' as const, appUrl: 'https://example.invalid/' };

describe('report alert email', () => {
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue({ success: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('tells support what kind of report it is and where to read it', async () => {
    await alertTeamOfReport(report);
    const mail = send.mock.calls[0][0];
    expect(mail.to).toBe('support@myitutor.com');
    expect(mail.subject).toBe('Report to review: class post');
    expect(mail.text).toContain('Reason: Bullying or harassment.');
    expect(mail.text).toContain('https://example.invalid/admin/message-reports');
  });

  it('can be pointed at another address', async () => {
    vi.stubEnv('REPORT_ALERT_EMAIL', 'safety@example.invalid');
    await alertTeamOfReport(report);
    expect(send.mock.calls[0][0].to).toBe('safety@example.invalid');
  });

  it('never fails the report when the email does', async () => {
    send.mockRejectedValueOnce(new Error('mail down'));
    await expect(alertTeamOfReport(report)).resolves.toBeUndefined();
    send.mockResolvedValueOnce({ success: false, error: 'refused' });
    await expect(alertTeamOfReport(report)).resolves.toBeUndefined();
  });
});
