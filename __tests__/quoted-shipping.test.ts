// A shop that quotes shipping after the order (SiteConfig.shippingNote): no "Free" shipping anywhere it charged nothing.
import { afterEach, describe, expect, it } from 'vitest';
import { quotedShipping } from '@/lib/storefront';
import { orderConfirmation } from '@/lib/email/templates/order-confirmation';
import { statusUpdate } from '@/lib/email/templates/status-update';
import { setSiteKey } from '@/lib/site';
import { orderShipping } from '@/lib/order-shipping';

afterEach(() => setSiteKey(undefined));

const NOTE = 'Shipping is not included; we will email you the amount.';
const order = { id: 7, totalAmount: 250, shippingAddress: '1 Elm St', createdAt: '2027-01-02T00:00:00Z', fulfillment: 'ship' as const, shippingAmount: 0, trackingCarrier: null, trackingNumber: null };
const mail = (shippingNote: string | null) =>
  orderConfirmation({ customer: { name: 'Sam', email: 'sam@example.com' }, order: { ...order, shippingNote }, items: [{ productName: 'Vest', quantity: 1, unitPrice: 250 }], trackingUrl: 'https://shop.example/orders/7' });

// Stands in for the D1: the order row, and the shop's flat rate (0, as the shop quotes).
const d1 = (row: Record<string, unknown>) =>
  ({ prepare: (sql: string) => ({ bind: () => ({ first: async () => row }), first: async () => (sql.includes('shop_settings') ? { shipping_flat: 0 } : row) }) }) as unknown as D1Database;

describe('quoted shipping', () => {
  it('says shipping is included for an order made from a quote, and never claims tax is left out once it was worked out', async () => {
    setSiteKey('example');
    const o = { shippingAmount: 0, taxAmount: 0, pickup: false };
    expect(await orderShipping(d1({ quote_id: 3 }), 7, o)).toEqual({ quoted: null, included: true });
    expect((await orderShipping(d1({ tax_calculation_id: 'taxcalc_1' }), 7, o)).quoted).toMatch(/^Shipping is not included in your total/);
    expect((await orderShipping(d1({}), 7, o)).quoted).toMatch(/sales tax are not included/);
    setSiteKey('4u3d');
    expect(await orderShipping(d1({ quote_id: 3 }), 7, o)).toEqual({ quoted: null, included: false });
  });

  it('applies only to a shipped order on a shop with the note and no flat rate', () => {
    expect(quotedShipping(NOTE, 0, false)).toBe(NOTE);
    expect(quotedShipping(NOTE, 8, false)).toBeNull();
    expect(quotedShipping(NOTE, 0, true)).toBeNull();
    expect(quotedShipping(undefined, 0, false)).toBeNull();
  });

  it('stands in the confirmation email where the shipping line was, in both parts', () => {
    const quoted = mail(NOTE);
    expect(quoted.text).toContain(NOTE);
    expect(quoted.html).toContain(NOTE);
    expect(quoted.text).not.toContain('Shipping: Free');
    expect(quoted.html).not.toContain('>Free<');
    expect(mail(null).text).toContain('Shipping: Free');
  });

  it('a drop shop’s emails never speak of printing; other shops’ are unchanged', () => {
    const update = () => statusUpdate({ customer: { name: 'Sam', email: 'sam@example.com' }, order, newStatus: 'processing', trackingUrl: 'https://shop.example/orders/7' });
    setSiteKey('example');
    expect(`${mail(NOTE).text} ${mail(NOTE).html}`).not.toMatch(/printed|the maker/i);
    expect(update().text).not.toMatch(/printed/i);
    setSiteKey('4u3d');
    expect(mail(null).html).toContain('Made-to-order pieces are printed now');
    expect(update().html).toContain('being printed');
  });
});
