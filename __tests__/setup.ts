// Global test setup
import { afterEach, vi } from 'vitest';

// No test reaches Stripe. A call no test has mocked (say lib/stripe.ts stripeAccount, read when a payment is made) throws
// here and FAILS the test it happened in (lib/stripe.ts swallows network errors, so the test itself might not notice).
// Mock the function, or spy on fetch, in the test instead. Tests that spy on fetch still see every call.
const unmockedStripe: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith('https://api.stripe.com/')) {
    unmockedStripe.push(url);
    throw new Error(`A test called Stripe without mocking it: ${url}`);
  }
  return realFetch(input, init);
}) as typeof fetch;
afterEach(() => {
  const calls = unmockedStripe.splice(0);
  if (calls.length) throw new Error(`A test called Stripe without mocking it (mock the lib/stripe.ts function or spy on fetch): ${calls.join(', ')}`);
});

function createMockD1() {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      all: vi.fn().mockResolvedValue({ results: [] }),
      first: vi.fn().mockResolvedValue(null),
      run: vi.fn().mockResolvedValue({ success: true }),
    }),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn().mockResolvedValue({ count: 0 }),
  };
}

function createMockR2() {
  return {
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
  };
}

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({
    env: {
      DB: createMockD1(),
      IMAGES: createMockR2(),
    },
  }),
}));
