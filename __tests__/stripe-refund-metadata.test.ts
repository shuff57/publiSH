// The first-order refund's guard against refunding twice (lib/first-order.ts): the refund carries the order in Stripe
// metadata, and the PaymentIntent's refunds are read back with it. Stripe itself is a stubbed fetch.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRefund, listRefunds } from '@/lib/stripe';

afterEach(() => vi.unstubAllGlobals());

describe('Stripe refunds: metadata out, metadata back', () => {
  it('createRefund sends the metadata, the key and the amount; listRefunds reads each refund’s metadata', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (String(url).includes('/refunds?')) {
          return new Response(JSON.stringify({ data: [{ id: 're_1', status: 'succeeded', amount: 600, metadata: { first_order: '42' } }, { id: 're_2', status: 'succeeded', amount: 100 }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 're_1', status: 'succeeded', amount: 600 }), { status: 200 });
      })
    );
    await createRefund({ paymentIntentId: 'pi_42', amountCents: 600, idempotencyKey: 'first-order-42', metadata: { first_order: '42' }, secretKey: 'sk_test_x' });
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get('payment_intent')).toBe('pi_42');
    expect(body.get('amount')).toBe('600');
    expect(body.get('metadata[first_order]')).toBe('42');
    expect((calls[0].init.headers as Record<string, string>)['Idempotency-Key']).toBe('first-order-42');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk_test_x');
    expect(await listRefunds('pi_42', 'sk_test_x')).toEqual([
      { id: 're_1', status: 'succeeded', amount: 600, metadata: { first_order: '42' } },
      { id: 're_2', status: 'succeeded', amount: 100 },
    ]);
    expect(calls[1].url).toBe('https://api.stripe.com/v1/refunds?payment_intent=pi_42&limit=100');
  });
});
