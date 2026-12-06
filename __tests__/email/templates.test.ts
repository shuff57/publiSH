import { describe, it, expect } from 'vitest';
import { orderConfirmation } from '@/lib/email/templates/order-confirmation';
import { adminOrderAlert } from '@/lib/email/templates/admin-order-alert';
import { statusUpdate } from '@/lib/email/templates/status-update';
import { passwordReset } from '@/lib/email/templates/password-reset';
import { welcome } from '@/lib/email/templates/welcome';
import { escapeHtml } from '@/lib/email/templates/_layout';
import { LEGAL } from '@/lib/legal';

describe('email/templates/_layout', () => {
  it('escapeHtml escapes all five danger chars', () => {
    expect(escapeHtml(`<script>alert('x & "y"')</script>`)).toBe(
      '&lt;script&gt;alert(&#39;x &amp; &quot;y&quot;&#39;)&lt;/script&gt;'
    );
  });
});

describe('size in order emails', () => {
  const order = { id: 9, totalAmount: 136, shippingAddress: null, createdAt: '2026-04-17T00:00:00Z' };
  const items = [
    { productName: 'Vest', quantity: 1, unitPrice: 10, size: 'M' },
    { productName: 'Classic Tee', quantity: 7, unitPrice: 18, size: 'XL' },
    { productName: 'Hat', quantity: 1, unitPrice: 0, size: null },
  ];
  it('confirmation shows each line size in html and text', () => {
    const r = orderConfirmation({
      customer: { name: 'J', email: 'j@x.com' },
      order,
      items,
      trackingUrl: 'http://x/orders/9',
    });
    // 4U3D: the HTML puts the options summary on its own line under the name; text keeps "Name (options)".
    expect(r.html).toMatch(/Vest<\/span>[\s\S]*?>M<\/span>/);
    expect(r.html).toMatch(/Classic Tee<\/span>[\s\S]*?>XL<\/span>/);
    expect(r.text).toContain('Vest (M)');
    expect(r.text).toContain('Classic Tee x7 (XL)');
    expect(r.text).not.toContain('Hat (');
  });
  it('admin alert shows sizes too', () => {
    const r = adminOrderAlert({
      customer: { name: 'J', email: 'j@x.com', phone: null },
      order,
      items,
      adminUrl: 'http://x/admin/orders/9',
    });
    expect(r.html).toMatch(/Vest<\/span>[\s\S]*?>M<\/span>/);
    expect(r.text).toContain('Classic Tee (XL)');
  });
});

describe('orderConfirmation', () => {
  const base = {
    customer: { name: 'Jane Buyer', email: 'jane@example.com' },
    order: {
      id: 42,
      totalAmount: 250,
      shippingAddress: '1 Main St\nSF, CA 94110',
      createdAt: '2026-04-17T00:00:00Z',
    },
    items: [
      { productName: 'Vest', quantity: 1, unitPrice: 250 },
    ],
    trackingUrl: 'http://localhost:3000/orders/42',
  };

  it('produces subject with order id', () => {
    const r = orderConfirmation(base);
    expect(r.subject).toContain('#42');
  });

  it('includes total in html and text', () => {
    const r = orderConfirmation(base);
    expect(r.html).toContain('$250.00');
    expect(r.text).toContain('$250.00');
  });

  it('escapes html-dangerous characters in customer name', () => {
    const r = orderConfirmation({
      ...base,
      customer: { name: '<script>evil</script>', email: 'x@y.z' },
    });
    expect(r.html).not.toContain('<script>evil</script>');
    expect(r.html).toContain('&lt;script&gt;evil&lt;/script&gt;');
  });

  it('omits shipping block when address is null', () => {
    const r = orderConfirmation({
      ...base,
      order: { ...base.order, shippingAddress: null },
    });
    expect(r.html).not.toContain('Ship to');
  });

  it('itemises multiple items with line subtotals', () => {
    const r = orderConfirmation({
      ...base,
      items: [
        { productName: 'Vest', quantity: 2, unitPrice: 100 },
        { productName: 'Tee', quantity: 1, unitPrice: 50 },
      ],
      order: { ...base.order, totalAmount: 250 },
    });
    expect(r.text).toContain('Vest');
    expect(r.text).toContain('x2');
    expect(r.text).toContain('$200.00');
    expect(r.text).toContain('Tee');
  });
});

describe('adminOrderAlert', () => {
  it('subject includes order id and total', () => {
    const r = adminOrderAlert({
      customer: { name: 'Jane', email: 'j@x.io', phone: null },
      order: { id: 7, totalAmount: 99.5, shippingAddress: null, createdAt: '' },
      items: [{ productName: 'Hat', quantity: 1, unitPrice: 99.5 }],
      adminUrl: 'http://localhost:3000/admin/orders/7',
    });
    expect(r.subject).toContain('#7');
    expect(r.subject).toContain('$99.50');
  });

  it('includes phone when provided', () => {
    const r = adminOrderAlert({
      customer: { name: 'Jane', email: 'j@x.io', phone: '555-0100' },
      order: { id: 1, totalAmount: 0, shippingAddress: null, createdAt: '' },
      items: [],
      adminUrl: 'u',
    });
    expect(r.html).toContain('555-0100');
  });
});

describe('statusUpdate', () => {
  it('uses status-specific headline', () => {
    const r = statusUpdate({
      customer: { name: 'Jane', email: 'j@x.io' },
      order: { id: 1, trackingCarrier: null, trackingNumber: null },
      newStatus: 'shipped',
      trackingUrl: 'u',
    });
    expect(r.subject).toContain('On its way');
    expect(r.text).toContain('On its way');
  });

  it('shows tracking only when shipped + carrier+number present', () => {
    const r = statusUpdate({
      customer: { name: 'Jane', email: 'j@x.io' },
      order: { id: 1, trackingCarrier: 'USPS', trackingNumber: '9400111' },
      newStatus: 'shipped',
      trackingUrl: 'u',
    });
    expect(r.html).toContain('USPS');
    expect(r.html).toContain('9400111');
  });

  it('hides tracking block for non-shipped statuses', () => {
    const r = statusUpdate({
      customer: { name: 'Jane', email: 'j@x.io' },
      order: { id: 1, trackingCarrier: 'USPS', trackingNumber: '9400111' },
      newStatus: 'processing',
      trackingUrl: 'u',
    });
    expect(r.html).not.toContain('9400111');
  });
});

describe('passwordReset', () => {
  it('includes expiry minutes and reset url', () => {
    const r = passwordReset({
      email: 'x@y.io',
      resetUrl: 'http://localhost:3000/reset-password/abc',
      expiresInMinutes: 30,
    });
    expect(r.html).toContain('30 minutes');
    expect(r.html).toContain('http://localhost:3000/reset-password/abc');
    expect(r.text).toContain('http://localhost:3000/reset-password/abc');
  });
});

describe('welcome', () => {
  it('greets by name and links to account', () => {
    const r = welcome({ name: 'Jane', accountUrl: 'http://localhost:3000/account' });
    expect(r.html).toContain('Hi Jane');
    expect(r.html).toContain('http://localhost:3000/account');
  });
});

describe('legal footer and returns link', () => {
  const returnsUrl = `${LEGAL.siteUrl}/returns`;
  const order = { id: 5, totalAmount: 20, shippingAddress: null, createdAt: '' };
  const customer = { name: 'J', email: 'j@x.com' };

  it('every customer email carries business name and support email in html and text', () => {
    const emails = [
      welcome({ name: 'J', accountUrl: 'http://x/a' }),
      passwordReset({ email: 'j@x.com', resetUrl: 'http://x/r', expiresInMinutes: 30 }),
      statusUpdate({
        customer,
        order: { id: 1, trackingCarrier: null, trackingNumber: null },
        newStatus: 'processing',
        trackingUrl: 'u',
      }),
      orderConfirmation({
        customer,
        order,
        items: [{ productName: 'Vest', quantity: 1, unitPrice: 20 }],
        trackingUrl: 'u',
      }),
    ];
    for (const r of emails) {
      for (const body of [r.html, r.text]) {
        expect(body).toContain(LEGAL.businessName);
        expect(body).toContain(LEGAL.supportEmail);
      }
    }
  });

  it('order confirmation links to returns and has no final-sale line for catalog items', () => {
    const r = orderConfirmation({
      customer,
      order,
      items: [{ productName: 'Vest', quantity: 1, unitPrice: 20 }],
      trackingUrl: 'u',
    });
    expect(r.html).toContain(returnsUrl);
    expect(r.text).toContain(returnsUrl);
    expect(r.text).not.toContain('final sale');
  });

  it('status update links to returns', () => {
    const r = statusUpdate({
      customer,
      order: { id: 1, trackingCarrier: null, trackingNumber: null },
      newStatus: 'processing',
      trackingUrl: 'u',
    });
    expect(r.html).toContain(returnsUrl);
    expect(r.text).toContain(returnsUrl);
  });
});


describe('account emails carry this site’s name', () => {
  it('welcome and password reset name the site, never another one', async () => {
    const { welcome } = await import('@/lib/email/templates/welcome');
    const { passwordReset } = await import('@/lib/email/templates/password-reset');
    const w = welcome({ name: 'Ann', accountUrl: 'https://x/a' });
    const r = passwordReset({ email: 'a@x.com', resetUrl: 'https://x/r', expiresInMinutes: 30 });
    expect(w.subject).toBe('Welcome to 4U3D');
    expect(r.subject).toBe('Reset your 4U3D password');
    for (const m of [w, r]) expect(`${m.subject} ${m.html} ${m.text}`).not.toMatch(/threads/i);
    expect(w.text).toContain('Hi Ann,');
  });
});
