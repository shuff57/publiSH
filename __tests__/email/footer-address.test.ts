import { describe, it, expect, vi, beforeEach } from 'vitest';

beforeEach(() => {
  vi.resetModules();
});

async function footerWith(mailingAddress: string) {
  vi.doMock('@/lib/legal', () => ({
    LEGAL: {
      businessName: 'Biz',
      supportEmail: 's@x.com',
      mailingAddress,
      damageReportDays: 14,
      siteUrl: 'https://x.test',
      updated: '',
    },
  }));
  // Any customer email shares the footer; the welcome email is the simplest.
  const { welcome } = await import('@/lib/email/templates/welcome');
  return welcome({ name: 'J', accountUrl: 'http://x/a' });
}

describe('email footer mailing address', () => {
  it('prints a real address in html and text', async () => {
    const r = await footerWith('1 Main St, Chico, CA 95926');
    expect(r.html).toContain('1 Main St, Chico, CA 95926');
    expect(r.text).toContain('1 Main St, Chico, CA 95926');
  });

  it('never prints the bracketed placeholder', async () => {
    const r = await footerWith('[Mailing address — city, CA ZIP]');
    expect(r.html).not.toContain('[Mailing address');
    expect(r.text).not.toContain('[Mailing address');
  });
});
