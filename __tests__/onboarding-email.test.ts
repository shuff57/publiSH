import { afterEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('@/lib/email/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email/transport')>()),
  sendEmail: vi.fn(async () => ({ success: true, error: null })),
}));

const { sendEmail } = await import('@/lib/email/transport');
const { sendIntakeDone, sendJoinRequestAlert } = await import('@/lib/email/send');
const { SITES } = await import('@/lib/sites');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const join = () => sendJoinRequestAlert({ name: 'Juniper Repair Studio', kind: 'services' });
const intake = () => sendIntakeDone({ name: 'Juniper Repair Studio', progress: { answered: 12, total: 12 } });

describe('staging onboarding mail', () => {
  it('routes both notifications to the configured test inbox in staging only', async () => {
    vi.stubEnv('SHOP_ENV', 'staging');
    vi.stubEnv('PUBLISH_ONBOARDING_TEST_INBOX', 'test-inbox@example.test');
    await join();
    await intake();
    expect(sendEmail).toHaveBeenNthCalledWith(1, expect.objectContaining({ kind: 'join_request', to: 'test-inbox@example.test' }));
    expect(sendEmail).toHaveBeenNthCalledWith(2, expect.objectContaining({ kind: 'intake_done', to: 'test-inbox@example.test' }));
    vi.stubEnv('SHOP_ENV', 'production');
    await intake();
    expect(sendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: SITES.showcase.legal.supportEmail }));
  });

  it('keeps a mistyped test inbox from sending to the owner', async () => {
    vi.stubEnv('SHOP_ENV', 'staging');
    vi.stubEnv('PUBLISH_ONBOARDING_TEST_INBOX', 'untested-address');
    expect(await join()).toMatchObject({ success: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
