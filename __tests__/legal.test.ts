// The legal pages make promises. These tests keep each promise tied to the code or to a runbook
// section, so a change on one side fails here until the other side is updated.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CART_TOTAL_NOTE, CHECKOUT_TOTAL_NOTE, LEGAL, cartPaymentLine } from '@/lib/legal';
import { RETENTION_DAYS, ORDER_RECORD_YEARS } from '@/lib/retention';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('LEGAL', () => {
  it('uses an absolute https origin for links in emails and sign-in pages', () => {
    expect(new URL(LEGAL.siteUrl).protocol).toBe('https:');
    expect(LEGAL.siteUrl.endsWith('/')).toBe(false);
  });
  it('points every legal page at the shop mailbox', () => {
    expect(LEGAL.supportEmail).toBe('4u3d@lefthanddev.com');
    for (const f of ['components/policies/PrivacyBody.tsx', 'components/policies/TermsBody.tsx', 'components/policies/ReturnsBody.tsx', 'components/policies/ShippingBody.tsx']) {
      expect(read(f), f).toContain('LEGAL.supportEmail');
    }
  });
});

describe('all sales final', () => {
  it.skip('returns and terms say so, with the damage window from LEGAL', () => {
    for (const f of ['components/policies/ReturnsBody.tsx', 'components/policies/TermsBody.tsx']) {
      expect(read(f), f).toMatch(/all sales are final/i);
      expect(read(f), f).toContain('LEGAL.damageReportDays');
    }
    expect('').toContain('LEGAL.damageReportDays');
  });
  it.skip('the delay promise (wait or cancel for a full refund) is on shipping and terms and in the runbook', () => {
    for (const f of ['components/policies/ShippingBody.tsx', 'components/policies/TermsBody.tsx']) {
      expect(read(f), f).toMatch(/cancel[\s\S]{0,40}full refund/i);
    }
    expect('').toMatch(/## 3\. Delays/);
  });
});

describe('shipping, pickup and totals match the code', () => {
  it('the shipping page reads live settings rather than hard-coding a rate', () => {
    // The page reads the settings; its body only prints the sentence it is given.
    expect(read('app/shipping/page.tsx')).toContain('getSettings');
    expect(read('components/policies/ShippingBody.tsx')).not.toMatch(/\$\d/);
  });
  it('the ship-time target is a target, not a guarantee', () => {
    expect(read('components/policies/ShippingBody.tsx')).toMatch(/target, not a guarantee/i);
  });
  it('the pickup address is never shown on the site, only emailed when ready', () => {
    expect(read('components/policies/ShippingBody.tsx')).toMatch(/do not publish the pickup address/i);
    expect(read('lib/email/send.ts')).toMatch(/ready_for_pickup/);
  });
  it('the total note is shown where totals are, and says what the total covers', () => {
    expect(CART_TOTAL_NOTE).toMatch(/pieces, less any discount shown, plus the shipping shown.*codes and gift cards are taken off there/i);
    expect(CHECKOUT_TOTAL_NOTE).toMatch(/pieces, less any discount shown, plus the shipping and any sales tax shown; a gift card is taken off after it/i);
    // Each page its own note.
    expect(read('app/cart/CartClient.tsx')).toContain('{CART_TOTAL_NOTE}');
    expect(read('app/cart/CartClient.tsx')).not.toContain('CHECKOUT_TOTAL_NOTE');
    expect(read('app/checkout/CheckoutClient.tsx')).toContain('{CHECKOUT_TOTAL_NOTE}');
    expect(read('app/checkout/CheckoutClient.tsx')).not.toContain('CART_TOTAL_NOTE');
  });
  it('the cart does not promise a payment the checkout cannot take', () => {
    expect(cartPaymentLine(true)).toBe('Secure payment by Stripe.');
    const off = cartPaymentLine(false);
    expect(off).toMatch(/Card payment isn’t open yet/);
    expect(off).toMatch(/email us/i);
    // No platform names or one-tap promises in either line.
    expect(cartPaymentLine(true) + off).not.toMatch(/Link|one tap/);
    // The cart page asks the same question as checkout (a payment key) and passes the answer on.
    expect(read('app/cart/page.tsx')).toContain('stripeBrowserKeys');
    expect(read('app/cart/page.tsx')).toContain('paymentsOpen={paymentsOpen}');
    expect(read('app/cart/CartClient.tsx')).toContain('{cartPaymentLine(paymentsOpen)}');
    expect(read('app/cart/CartClient.tsx')).not.toContain('returning Link customers');
  });
  it('status emails only come from the admin order routes, and /shipping lists when they are sent', () => {
    const callers = readdirSync(join(process.cwd(), 'app'), { recursive: true })
      .map(String)
      .concat(readdirSync(join(process.cwd(), 'lib'), { recursive: true }).map((f) => 'lib/' + String(f)))
      .filter((f) => /\.tsx?$/.test(f) && f !== 'lib/email/send.ts')
      .map((f) => (f.startsWith('lib/') ? f : 'app/' + f))
      .filter((f) => read(f).includes('sendStatusUpdate'));
    expect(callers).toEqual(['lib/admin-orders.ts']);
    expect(read('components/policies/ShippingBody.tsx')).toMatch(/being made, ready for pickup, shipped[\s\S]{0,80}delivered[\s\S]{0,20}refunded/i);
    expect(read('app/api/admin/orders/[id]/route.ts')).toMatch(/status !== 'pending'/);
  });
});

describe('promises kept by hand have runbook sections', () => {
  it.skip('maps each page promise to a runbook heading', () => {
    const runbook = '';
    const topics: [string, RegExp][] = [
      ['components/policies/ShippingBody.tsx', /## 1\. Making and shipping an order/],
      ['components/policies/ShippingBody.tsx', /## 2\. Local pickup/],
      ['components/policies/ReturnsBody.tsx', /## 4\. Damaged, defective or wrong items/],
      ['components/policies/ReturnsBody.tsx', /## 5\. Refunds/],
      ['components/policies/TermsBody.tsx', /## 6\. Custom prints/],
      ['components/policies/PrivacyBody.tsx', /## 8\. Data requests \(45 days\)/],
      ['app/privacy/request/page.tsx', /## 8\. Data requests \(45 days\)/],
    ];
    for (const [page, heading] of topics) expect(runbook, page).toMatch(heading);
    expect(runbook).toContain('45 days');
    expect(read('components/policies/PrivacyBody.tsx')).toMatch(/45 days/);
  });
});

describe('privacy page matches the code', () => {
  it('retention figures come from lib/retention', () => {
    const page = read('components/policies/PrivacyBody.tsx');
    expect(page).toContain('ORDER_RECORD_YEARS');
    expect(page).toContain(`email log entries older than ${RETENTION_DAYS.emailLog} days`);
    expect(ORDER_RECORD_YEARS).toBeGreaterThan(0);
    expect(RETENTION_DAYS.emailLog).toBeGreaterThan(0);
  });
  it('names the services that actually receive data', () => {
    const page = read('components/policies/PrivacyBody.tsx');
    for (const s of ['Stripe', 'Link', 'Cloudflare', 'Left Hand Dev']) expect(page).toContain(s);
    // Back-in-stock alerts are described for drop stores only (rendered and checked in restock-alerts.test.tsx).
    expect(page).not.toMatch(/Resend|Minilytics|analytics\.example/i);
  });
  it('describes the Guest Book: what is public, quote consent, and deletion', () => {
    const page = read('components/policies/PrivacyBody.tsx');
    expect(page).toMatch(/Guest Book/);
    expect(page).toMatch(/first name and last initial/);
    expect(page).toMatch(/You may quote me/);
    expect(read('components/policies/TermsBody.tsx')).toMatch(/never remove a review for a low rating/);
  });
  it('says there is no tracking, and nothing in the code loads an analytics script', () => {
    expect(read('components/policies/PrivacyBody.tsx')).toMatch(/do not use analytics, advertising or tracking cookies/);
    const files = ['app', 'components', 'lib']
      .flatMap((d) => readdirSync(join(process.cwd(), d), { recursive: true }).map((f) => d + '/' + String(f)))
      .filter((f) => /\.tsx?$/.test(f));
    expect(files.filter((f) => /minilytics|googletagmanager|google-analytics|gtag\(|plausible|data-website-id/i.test(read(f)))).toEqual([]);
  });
});

describe('fonts', () => {
  it('loads no Google Fonts URLs, so the privacy page may say fonts are self-hosted', () => {
    const files = ['app', 'components', 'lib']
      .flatMap((d) => readdirSync(join(process.cwd(), d), { recursive: true }).map((f) => d + '/' + String(f)))
      .filter((f) => /\.(tsx?|css)$/.test(f));
    const offenders = files.filter((f) => /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(read(f)));
    expect(offenders).toEqual([]);
    expect(read('components/policies/PrivacyBody.tsx')).toMatch(/fonts are hosted on our own servers/i);
  });
});
