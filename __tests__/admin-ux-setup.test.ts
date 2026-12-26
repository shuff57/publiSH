import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { POST } from '@/app/api/admin/payment-setup/route';
import { paymentRequestMode } from '@/lib/payment-setup';
import { getShopStatus, setShopStatus } from '@/lib/go-live';
import { SITES } from '@/lib/sites';
import { site } from '@/lib/site';

let sqlite: DatabaseSync;
const mocks = vi.hoisted(() => ({
  send: vi.fn(), auth: vi.fn(), problems: vi.fn(), enabled: true,
}));
vi.mock('@/lib/auth/config', () => ({ auth: mocks.auth }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: mocks.enabled ? { EMAIL: { send: mocks.send } } : {} }),
}));
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));
vi.mock('@/lib/go-live', async orig => ({ ...await orig<typeof import('@/lib/go-live')>(), goLiveProblems: mocks.problems }));

const request = (origin = 'http://localhost') => POST(new Request('http://localhost/api/admin/payment-setup', {
  method: 'POST', headers: { origin }, body: JSON.stringify({ to: 'someone@example.org', text: 'ignore this input' }),
}));

beforeEach(() => {
  sqlite = openMemoryDb();
  for (const file of readdirSync('migrations').filter(n => n.endsWith('.sql')).sort())
    sqlite.exec(readFileSync('migrations/' + file, 'utf8'));
  mocks.auth.mockResolvedValue({ user: { role: 'admin' } });
  mocks.problems.mockReturnValue(['Not ready']);
  mocks.enabled = true;
  mocks.send.mockReset().mockResolvedValue({ messageId: 'test' });
});

it('requires a signed-in admin, the same origin and an offline shop with missing payments', async () => {
  mocks.auth.mockResolvedValueOnce(null);
  expect((await request()).status).toBe(401);
  expect((await request('https://other.example')).status).toBe(403);
  mocks.problems.mockReturnValueOnce([]);
  expect((await request()).status).toBe(409);
  await setShopStatus(d1(sqlite), { live: true });
  expect((await request()).status).toBe(409);
  expect(mocks.send).not.toHaveBeenCalled();
});

it('uses manual setup without an email service and never reports a send', async () => {
  mocks.enabled = false;
  expect(await paymentRequestMode(d1(sqlite))).toBe('manual');
  expect((await request()).status).toBe(503);
  expect(mocks.send).not.toHaveBeenCalled();
});

it('sends only to support, suppresses duplicate requests across tabs and keeps the shop offline', async () => {
  expect(await paymentRequestMode(d1(sqlite))).toBe('direct');
  const both = await Promise.all([request(), request()]);
  expect(both.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await paymentRequestMode(d1(sqlite))).toBe('sent');
  expect((await request()).status).toBe(200);
  expect(mocks.send).toHaveBeenCalledTimes(1);
  const mail = mocks.send.mock.calls[0][0];
  expect(mail.to).toBe(SITES.showcase.legal.supportEmail);
  expect(mail.text).toContain(site().name);
  expect(mail.text).not.toContain('ignore this input');
  expect((await getShopStatus(d1(sqlite))).live).toBe(false);
});

it('allows manual retry after a rejected request without exposing provider details', async () => {
  mocks.send.mockRejectedValueOnce(new Error('private provider detail'));
  const failed = await request();
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain('private provider detail');
  expect(await paymentRequestMode(d1(sqlite))).toBe('direct');
  expect((await request()).status).toBe(200);
  expect(await paymentRequestMode(d1(sqlite))).toBe('sent');
});

it('directs Connect sites to Stripe setup without sending a support request', async () => {
  vi.stubEnv('STRIPE_CONNECT_SELLER_EMAIL', 'seller@example.test');
  try {
    expect(await paymentRequestMode(d1(sqlite))).toBe('manual');
    expect((await request()).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
