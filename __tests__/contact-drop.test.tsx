// A drop store's own contact page and form (lib/storefront.ts, app/contact, app/api/contact): off for every other
// site. Made-up shops only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
const sendEmail = vi.fn(async (input: Record<string, unknown>) => ({ success: !!input, error: null }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/email/transport', () => ({ sendEmail }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));

const { POST } = await import('@/app/api/contact/route');
const { default: ContactAddress } = await import('@/app/contact/page');
const { default: DropContactPage } = await import('@/components/storefront/drop/ContactPage');
const { default: PrivacyPage } = await import('@/app/privacy/page');
const { SITES } = await import('@/lib/sites');
type SiteConfig = import('@/lib/sites').SiteConfig;
const { setSiteKey } = await import('@/lib/site');
const { contactPathOf } = await import('@/lib/contact-path');
const { getPerson, listPeople } = await import('@/lib/contacts');
const { purgeExpiredData } = await import('@/lib/retention');
const { previewOff } = await import('@/lib/preview');

const dropShop = { ...SITES['testcandles' as keyof typeof SITES], key: 'threadclub', name: 'Thread Club', storefront: 'drop' as const, orderBy: undefined, classes: false };

/** This Worker is the made-up drop store. */
const asDropShop = () => {
  globalThis.__SITE_CONFIG__ = dropShop;
  globalThis.__SITE_KEY__ = dropShop.key;
};

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sendEmail.mockClear();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://threadclub.example');
  vi.stubEnv('ADMIN_NOTIFY_EMAIL', '');
  asDropShop();
});
afterEach(() => {
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

const good = { name: 'Robin Vale', email: 'Robin@Example.com', message: 'Is the denim jacket still there?\nThanks' };
function post(body: unknown = good, headers: Record<string, string> = {}) {
  return POST(
    new Request('https://threadclub.example/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://threadclub.example', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}
const rows = () => sqlite.prepare('SELECT name, email, message, page, read_at FROM contact_messages').all() as Record<string, unknown>[];
const ownerAddress = (email: string) => sqlite.prepare('UPDATE shop_settings SET maker_email = ? WHERE id = 1').run(email);

describe('every other site', () => {
  it('has no such route: 404, nothing stored, nothing sent', async () => {
    for (const key of ['4u3d', 'showcase', 'testcandles', 'testclub']) {
      setSiteKey(key);
      const res = await post();
      expect(res.status, key).toBe(404);
    }
    expect(rows()).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('keeps its contact page where it was', () => {
    expect(contactPathOf(SITES['4u3d'] as SiteConfig)).toBe('/custom');
    expect(contactPathOf(dropShop)).toBe('/contact');
  });
});

describe('the page', () => {
  it('a drop store shows its own form at /contact', async () => {
    const el = (await ContactAddress({ searchParams: Promise.resolve({}) })) as ReactElement;
    expect(el.type).toBe(DropContactPage);
    const html = renderToStaticMarkup(el);
    for (const part of ['>Contact</h1>', 'name="name"', 'type="email"', 'name="message"', 'Send Message', 'name="website"']) expect(html).toContain(part);
  });
});

describe('a message', () => {
  it('lands in Admin → Contacts and is emailed to the shop, with the sender as Reply-To', async () => {
    ownerAddress('owner@threadclub.example');
    const res = await post();
    expect(res.status).toBe(201);
    expect(rows()).toEqual([{ name: 'Robin Vale', email: 'robin@example.com', message: good.message, page: '/contact', read_at: null }]);
    expect((await listPeople(d1(sqlite)))[0]).toMatchObject({ email: 'robin@example.com', messages: 1, unread: 1 });
    expect((await getPerson(d1(sqlite), 'robin@example.com'))?.timeline[0]).toMatchObject({ kind: 'message', message: good.message, page: '/contact' });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail).toMatchObject({ to: 'owner@threadclub.example', replyTo: 'robin@example.com', kind: 'admin_alert' });
    expect(mail.subject).toBe('New contact message — Thread Club');
    expect(mail.text).toContain('Is the denim jacket still there?');
  });

  it('uses the Worker’s ADMIN_NOTIFY_EMAIL when the shop has set no address, and is still kept with neither', async () => {
    expect((await post()).status).toBe(201);
    expect(rows()).toHaveLength(1);
    expect(sendEmail).not.toHaveBeenCalled();
    vi.stubEnv('ADMIN_NOTIFY_EMAIL', 'fallback@threadclub.example');
    await post({ ...good, email: 'sam@example.com' });
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'fallback@threadclub.example' });
  });

  it('is kept, and the sender told so, when the email fails', async () => {
    ownerAddress('owner@threadclub.example');
    sendEmail.mockRejectedValueOnce(new Error('down'));
    expect((await post()).status).toBe(201);
    expect(rows()).toHaveLength(1);
  });

  it('escapes what the visitor typed in the email', async () => {
    ownerAddress('owner@threadclub.example');
    await post({ ...good, name: '<img src=x>', message: '<script>no()</script>' });
    const { html } = sendEmail.mock.calls[0][0] as { html: string };
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
  });
});

describe('what is refused', () => {
  it('another origin', async () => {
    expect((await post(good, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect(rows()).toEqual([]);
  });

  it('missing, long and unmailable fields', async () => {
    for (const bad of [
      { ...good, name: ' ' },
      { ...good, message: '' },
      { ...good, email: 'robin' },
      { ...good, email: 'a@b.com, c@d.com' },
      { ...good, email: 'Robin <robin@example.com>' },
      { ...good, name: 'n'.repeat(101) },
      { ...good, message: 'm'.repeat(4001) },
      'not json',
      'null',
    ]) {
      expect((await post(bad)).status, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect((await post({ ...good, message: 'm'.repeat(40_000) })).status).toBe(413);
    expect(rows()).toEqual([]);
  });

  it('a bot that fills the hidden field gets the usual answer and nothing happens', async () => {
    ownerAddress('owner@threadclub.example');
    expect((await post({ ...good, website: 'https://spam.example' })).status).toBe(201);
    expect(rows()).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('a second message from one mailbox within five minutes', async () => {
    expect((await post()).status).toBe(201);
    const again = await post({ ...good, email: 'robin@example.com' });
    expect(again.status).toBe(429);
    expect(again.headers.get('retry-after')).toBeTruthy();
    expect(rows()).toHaveLength(1);
    const keys = sqlite.prepare("SELECT key FROM rate_limits WHERE key LIKE 'contactMailbox:%'").all() as { key: string }[];
    expect(keys[0].key).not.toContain('robin');
  });

  it('two at once from one mailbox: one is kept', async () => {
    const both = await Promise.all([post(), post()]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 429]);
    expect(rows()).toHaveLength(1);
  });

  it('nothing for a message that couldn’t be kept: the sender can try again at once, then waits as usual', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    sqlite.exec('ALTER TABLE contact_messages RENAME TO away');
    expect((await post()).status).toBe(500);
    // Pressed twice while it was failing: the second is refused, and doesn't hold the retry up.
    expect((await Promise.all([post(), post()])).map((r) => r.status)).not.toContain(201);
    sqlite.exec('ALTER TABLE away RENAME TO contact_messages');
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(429);
    expect(rows()).toHaveLength(1);
    spy.mockRestore();
  });

  it('more than ten an hour from one address', async () => {
    const from = { 'cf-connecting-ip': '203.0.113.7' };
    for (let i = 0; i < 10; i++) expect((await post({ ...good, email: `v${i}@example.com` }, from)).status).toBe(201);
    expect((await post({ ...good, email: 'v10@example.com' }, from)).status).toBe(429);
  });

  it('anything on an open preview, where the page still shows', async () => {
    vi.stubEnv('PREVIEW', 'open');
    expect((await post()).status).toBe(409);
    expect(rows()).toEqual([]);
    expect(previewOff(dropShop)?.filter((o) => o.title === 'The contact form')).toEqual([expect.objectContaining({ paths: [] })]);
  });
});

describe('the privacy policy and the daily cleanup', () => {
  const policy = async () => {
    const el = (await PrivacyPage({})) as ReactElement<{ children: ReactElement }>;
    return renderToStaticMarkup(el.props.children).replace(/<[^>]+>/g, '');
  };

  it('a drop store’s policy says what the form keeps and for how long', async () => {
    const t = await policy();
    expect(t).toContain('Contact messages:');
    expect(t).toContain('copy of a message sent through our contact form is deleted after 90 days');
    // Each thing erased on request is its own item in the list.
    expect(t).toContain('the site’s copies of your messages, ');
    expect(t).toContain('contact-form and checkout requests are counted per IP address');
    expect(t).not.toContain('shared contact service');
  });

  it('messages from the form are deleted after 90 days', async () => {
    await post();
    sqlite.exec("UPDATE contact_messages SET created_at = datetime('now', '-91 days')");
    expect((await purgeExpiredData(d1(sqlite))).contactMessages).toBe(1);
    expect(rows()).toEqual([]);
  });
});
