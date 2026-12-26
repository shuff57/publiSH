// The email about a reported product review goes to the shop owner: the address in Admin → Settings.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const sendEmail = vi.fn();
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/email/transport', () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }));

const { sendReviewReportAlert } = await import('@/lib/email/send');

const input = { reportId: 3, reviewId: 1, replyId: null, productName: 'Tee <b>', excerpt: '<script>x</script>', reason: 'a & b' };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
  vi.stubEnv('ADMIN_NOTIFY_EMAIL', '');
  vi.stubEnv('AUTH_URL', 'https://shop.test');
});
afterEach(() => vi.unstubAllEnvs());

describe('the review report email', () => {
  it('goes to the shop owner’s address with a link to Admin → Reviews, the reported words escaped', async () => {
    sqlite.exec("UPDATE shop_settings SET maker_email = 'owner@threadclub.example' WHERE id = 1");
    expect(await sendReviewReportAlert(input)).toEqual({ success: true });
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.to).toBe('owner@threadclub.example');
    expect(sent.kind).toBe('admin_alert');
    expect(sent.text).toContain('https://shop.test/admin/reviews');
    expect(sent.html).not.toContain('<script>');
    expect(sent.html).toContain('a &amp; b');
  });

  it('sends nothing when the shop has no address', async () => {
    sqlite.exec('UPDATE shop_settings SET maker_email = NULL');
    expect(await sendReviewReportAlert(input)).toMatchObject({ success: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
