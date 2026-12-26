// The owner of a site still being made asks the team to open it (lib/open-site.ts, app/api/admin/open-site).
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const mail = vi.hoisted(() => ({ can: true, send: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: mail.auth }));
vi.mock('@/lib/email/transport', async (orig) => ({ ...(await orig<typeof import('@/lib/email/transport')>()), canSendEmail: () => mail.can, sendEmail: mail.send }));

const { openRequestMode, requestOpen } = await import('@/lib/open-site');
const { POST } = await import('@/app/api/admin/open-site/route');
// A made-up candle shop on a preview: the public copy of this code has no client sites.
await import('./helpers/test-sites');
const { setSiteKey } = await import('@/lib/site');
const post = (origin = 'http://localhost') => POST(new Request('http://localhost/api/admin/open-site', { method: 'POST', headers: { origin } }));

const publishHome = () => sqlite.exec(`INSERT INTO site_pages (key, published) VALUES ('home', '{"version":1,"sections":[]}') ON CONFLICT(key) DO UPDATE SET published = excluded.published`);

beforeEach(() => {
  sqlite = openMemoryDb();
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync('migrations/' + f, 'utf8'));
  mail.can = true;
  publishHome();
  mail.auth.mockReset().mockResolvedValue({ user: { role: 'admin' } });
  mail.send.mockReset().mockImplementation(async (m: { kind: string; to: string }) => {
    sqlite.exec(`INSERT INTO email_log (kind, to_email, success) VALUES ('${m.kind}', '${m.to}', 1)`);
    return { success: true, error: null };
  });
  setSiteKey('testcandles');
  vi.stubEnv('PREVIEW', 'open');
  vi.stubEnv('TRIAL', '');
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); });

describe('asking for the site to be opened', () => {
  it('is for the signed-in owner, from their own site', async () => {
    mail.auth.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    expect((await post('https://other.example')).status).toBe(403);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('sends one email to the team, says so afterwards, and never sends it twice', async () => {
    expect(await openRequestMode(d1(sqlite))).toBe('direct');
    expect((await post()).status).toBe(200);
    expect(mail.send).toHaveBeenCalledTimes(1);
    const sent = mail.send.mock.calls[0][0];
    expect(sent).toMatchObject({ kind: 'open_site', requireBinding: true });
    expect(sent.subject).toMatch(/^Please open /);
    expect(await openRequestMode(d1(sqlite))).toBe('sent');
    expect((await post()).status).toBe(200);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('says it did not go through when it did not, and can be tried again', async () => {
    mail.send.mockResolvedValueOnce({ success: false, error: 'down' });
    const res = await post();
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toMatch(/did not go through/);
    expect((await post()).status).toBe(200);
  });

  it('waits until there is a page to open: nothing is sent, and it says to publish first', async () => {
    sqlite.exec("DELETE FROM site_pages WHERE key = 'home'");
    expect(await openRequestMode(d1(sqlite))).toBe('early');
    const res = await post();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/Publish your Home page first/);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('never says it did not go when the mail service may have taken it', async () => {
    mail.send.mockResolvedValueOnce({ success: false, error: 'timeout', attempted: true });
    const said = ((await (await post()).json()) as { error: string }).error;
    expect(said).toMatch(/could not check/);
    expect(said).not.toMatch(/Try again/);
  });

  it('has nothing to ask for once the site is open, and offers an address where no mail can be sent', async () => {
    mail.can = false;
    expect(await requestOpen(d1(sqlite))).toBe('manual');
    vi.stubEnv('TRIAL', 'live');
    expect((await post()).status).toBe(409);
    expect(mail.send).not.toHaveBeenCalled();
  });
});
