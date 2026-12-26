// The Mailbox block in a card's Own domain fold (components/owner/MailboxPanel.tsx, lib/site-mail.ts): the mail domain
// field (suggested from the website domain), where their mail goes today, our MX held until the tick, the "waiting for
// the script" state with nothing to copy, the SPF/DMARC wording, and that the block stays when the website domain is
// gone. The site and domains are made up (a provisioned site, so its stage is the board's).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const KEY = 'tryout-b2';
const SESSION = 's'.repeat(48);
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(q) })) as ReactElement);
const cardOf = (html: string) => {
  const from = html.indexOf(`id="site-${KEY}"`);
  const to = html.indexOf('id="site-', from + 10);
  return html.slice(from, to === -1 ? undefined : to);
};
const mailboxOf = (html: string) => {
  const card = cardOf(html);
  const from = card.indexOf('data-mailbox');
  return from === -1 ? '' : card.slice(from, card.indexOf('</section>', from));
};
/** What the owner reads: the block's text, without its markup. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ');
const RECORDS = [
  { type: 'MX', name: 'example.com', value: '10 smtp.lefthanddev.com' },
  { type: 'TXT', name: 'example.com', value: 'v=spf1 include:_spf.lefthanddev.com -all' },
  { type: 'TXT', name: 'rsa-1._domainkey.example.com', value: 'v=DKIM1; k=rsa; p=RSAKEY' },
  { type: 'TXT', name: 'ed-1._domainkey.example.com', value: 'v=DKIM1; k=ed25519; p=EDKEY' },
  { type: 'TXT', name: '_dmarc.example.com', value: 'v=DMARC1; p=quarantine' },
  { type: 'CNAME', name: 'autoconfig.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: 'autodiscover.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: 'mta-sts.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'TXT', name: '_mta-sts.example.com', value: 'v=STSv1; id=1' },
  { type: 'TXT', name: '_smtp._tls.example.com', value: 'v=TLSRPTv1; rua=mailto:postmaster@lefthanddev.com' },
  { type: 'SRV', name: '_imaps._tcp.example.com', value: '0 1 993 smtp.lefthanddev.com' },
];
const lookup = (o: { mx?: string[]; spf?: string[]; dmarc?: string[]; ok?: boolean } = {}) =>
  JSON.stringify({ ok: o.ok ?? true, at: new Date().toISOString(), mx: o.mx ?? [], spf: o.spf ?? [], dmarc: o.dmarc ?? [], seen: { 'TXT rsa-1._domainkey.example.com': ['v=DKIM1;k=rsa;p=RSAKEY'] } });
const setWebsite = () => sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, checked_at) VALUES (?, 'www.example.com', 'cf-1', 'verified', ?)").run(KEY, new Date().toISOString());
const setMail = (o: { records?: unknown[]; existing?: string; move?: string } = {}) =>
  sqlite
    .prepare('INSERT INTO site_mail (site, mail_domain, records_json, existing_json, stalwart_at, move_ok_at, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    // Looked up just now, so the board doesn't ask DNS again while rendering.
    .run(KEY, 'example.com', JSON.stringify(o.records ?? []), o.existing ?? '{}', o.records ? '2026-12-10T10:00:00Z' : null, o.move ?? null, new Date().toISOString());

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Bakery', 'preview')").run(KEY);
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
  vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
  vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'test-token');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('4u3d');
});

describe('the Mailbox block', () => {
  it('no website domain yet: says to connect it first, no field', async () => {
    const box = mailboxOf(await render());
    expect(box).toContain('Mailbox');
    expect(box).toContain('Connect the website domain first');
    expect(box).not.toContain('name="domain"');
  });

  it('website domain, no mail domain: the field, suggested without www, posting to the owner mail route', async () => {
    setWebsite();
    const box = mailboxOf(await render());
    expect(box).toContain('action="/api/publish/owner/mail"');
    expect(box).toMatch(/<input[^>]*name="domain"[^>]*value="example.com"/);
    expect(box).toContain('value="save"');
    expect(box).toContain('Save the mail domain');
  });

  it('waiting for the script: says to run it, nothing to copy', async () => {
    setWebsite();
    setMail({ existing: lookup() });
    const box = mailboxOf(await render());
    expect(box).toContain('Mail server not set up yet: run the mailbox script on the setup call.');
    expect(box).not.toContain('Copy');
    expect(box).not.toContain('smtp.lefthanddev.com');
  });

  it('no records yet and their mail goes elsewhere: the tick comes first, before the script', async () => {
    setWebsite();
    setMail({ existing: lookup({ mx: ['aspmx.l.google.com'] }) });
    const box = mailboxOf(await render());
    const text = textOf(box).replace(/\s+/g, ' ');
    expect(text).toContain('Their mail goes to Google (Gmail) today. Tick Move their mail here with the client before running the mailbox script; the script won’t add the domain until then.');
    // The tick is there already, before any records.
    expect(box).toContain('value="move"');
    // Nothing tells the owner to run the script first.
    expect(text).not.toContain('run the mailbox script on the setup call');
    expect(text).toContain('The records to copy show here once the mailbox script has run.');
    // Not looked up yet, no records: Check now first, and the tick before the script.
    sqlite.exec('DELETE FROM site_mail');
    setMail({});
    const unknown = textOf(mailboxOf(await render())).replace(/\s+/g, ' ');
    expect(unknown).toContain('Press Check now before running the mailbox script');
    expect(unknown).not.toContain('run the mailbox script on the setup call');
  });

  it('ticked before the script ran: the script may add the domain now, and no MX is promised yet', async () => {
    setWebsite();
    setMail({ existing: lookup({ mx: ['aspmx.l.google.com'] }), move: '2026-12-11T18:00:00Z' });
    const text = textOf(mailboxOf(await render())).replace(/\s+/g, ' ');
    expect(text).toContain('Move their mail here: ticked');
    expect(text).toContain('The mailbox script can add the domain now; our MX record shows below once it has run.');
    expect(text).not.toContain('Our MX record is shown below.');
    expect(text).toContain('Their mail still goes to Google (Gmail) until they change it.');
    expect(text).toContain('run the mailbox script on the setup call');
  });

  it('the tick works with no records yet, and the gate is open only while it is needed', async () => {
    const { mailCard, setMoveOk, readMailOne } = await import('@/lib/site-mail');
    setWebsite();
    setMail({ existing: lookup({ mx: ['aspmx.l.google.com'] }) });
    const db = d1(sqlite);
    expect(mailCard((await readMailOne(db, KEY))!).tickFirst).toBe(true);
    expect(await setMoveOk(db, KEY, true)).toBeNull();
    expect(mailCard((await readMailOne(db, KEY))!).tickFirst).toBe(false);
    await setMoveOk(db, KEY, false);
    // Nobody else gets their mail: no tick needed first.
    sqlite.exec('DELETE FROM site_mail');
    setMail({ existing: lookup() });
    expect(mailCard((await readMailOne(db, KEY))!).tickFirst).toBe(false);
    // Records already in: the script has run, so the tick is no longer "first".
    sqlite.exec('DELETE FROM site_mail');
    setMail({ records: RECORDS, existing: lookup({ mx: ['aspmx.l.google.com'] }) });
    expect(mailCard((await readMailOne(db, KEY))!).tickFirst).toBe(false);
  });

  it('their mail goes to Google: it says so, holds our MX, and offers the tick', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup({ mx: ['aspmx.l.google.com'] }) });
    const box = mailboxOf(await render());
    expect(box).toContain('Their mail goes to Google (Gmail) today.');
    expect(box).toContain('value="move"');
    expect(box).not.toMatch(/>MX</);
    expect(box).not.toContain('10 smtp.lefthanddev.com');
    // Everything else is there.
    for (const t of ['Signature (RSA)', 'Signature (ed25519)', 'Policy', 'Secure delivery', 'TLS reports', 'Mail app setup', '_imaps._tcp.example.com', 'autodiscover.example.com']) expect(box, t).toContain(t);
  });

  it('ticked: our MX is shown with the tick’s date', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup({ mx: ['aspmx.l.google.com'] }), move: '2026-12-11T18:00:00Z' });
    const box = mailboxOf(await render());
    expect(box).toContain('Move their mail here: ticked');
    expect(box).toContain('2026');
    expect(box).toMatch(/>MX</);
    expect(box).toContain('10 smtp.lefthanddev.com');
    // On the mail server now: no Hold, and where removal is done instead.
    expect(box).not.toContain('value="hold"');
    expect(box).not.toContain('Hold our MX back again');
    expect(textOf(box).replace(/\s+/g, ' ')).toContain('The domain is on our mail server now. Taking it off is done with the mailbox script, not here.');
  });

  it('ticked before the script ran: Hold is still offered (the domain isn’t on the mail server yet)', async () => {
    setWebsite();
    setMail({ existing: lookup({ mx: ['aspmx.l.google.com'] }), move: '2026-12-11T18:00:00Z' });
    const box = mailboxOf(await render());
    expect(box).toContain('value="hold"');
    expect(box).not.toContain('Taking it off is done with the mailbox script');
  });

  it('a refused hold says why on the card', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup({ mx: ['aspmx.l.google.com'] }), move: '2026-12-11T18:00:00Z' });
    const card = cardOf(await render({ error: 'mail_on_server', site: KEY, did: 'mail_hold' }));
    expect(textOf(card).replace(/\s+/g, ' ')).toContain('Taking the domain off the mail server is done with the mailbox script.');
  });

  it('not looked up yet: MX held all the same', async () => {
    setWebsite();
    setMail({ records: RECORDS });
    const box = mailboxOf(await render());
    expect(box).toContain('couldn’t be looked up yet');
    expect(box).not.toMatch(/>MX</);
  });

  it('their SPF exists: "change", the merged value, and never "add"', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup({ spf: ['v=spf1 include:_spf.google.com ~all'] }) });
    const box = mailboxOf(await render());
    expect(box).toContain('Change their existing record to this');
    expect(box).toContain('v=spf1 include:_spf.google.com include:_spf.lefthanddev.com ~all');
    expect(box).toContain('Never a second SPF record');
    expect(textOf(box)).not.toMatch(/\badd\b/i);
    expect(box).toContain('data-verb="change"');
  });

  it('their DMARC exists: keep theirs, and ours isn’t shown', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup({ dmarc: ['v=DMARC1; p=none'] }) });
    const box = mailboxOf(await render());
    expect(box).toContain('They have a DMARC policy already: keep theirs');
    expect(box).toContain('v=DMARC1; p=none');
    expect(box).not.toContain('v=DMARC1; p=quarantine');
    expect(textOf(box)).not.toMatch(/\badd\b/i);
  });

  it('found / not found from the lookup', async () => {
    setWebsite();
    setMail({ records: RECORDS, existing: lookup() });
    const box = mailboxOf(await render());
    expect(box).toContain('✓ Found');
    expect(box).toContain('Not found yet');
  });

  it('the website domain removed: the mailbox and its records stay on the card', async () => {
    setMail({ records: RECORDS, existing: lookup(), move: '2026-12-11T18:00:00Z' });
    const card = cardOf(await render({ saved: KEY, site: KEY, did: 'domain_remove' }));
    expect(card).toContain('Mail on example.com is not changed.');
    const box = mailboxOf(await render());
    expect(box).toContain('example.com');
    expect(box).toContain('10 smtp.lefthanddev.com');
    // No website domain to check a new mail domain against, so no change form.
    expect(box).not.toContain('Change the mail domain');
  });

  it('a refused save says why in the Mailbox block, with the fold open', async () => {
    setWebsite();
    const card = cardOf(await render({ error: 'mail_not_parent', site: KEY, did: 'mail_save' }));
    expect(card).toMatch(/<details[^>]*open=""[^>]*><summary>Own domain/);
    expect(mailboxOf(card)).toContain('The mail domain must be the website’s domain or the one above it');
    expect(card).not.toContain('didn’t go through for');
  });

  it('4U3D has no mailbox (its stage is not the board’s)', async () => {
    const html = await render();
    const from = html.indexOf('id="site-4u3d"');
    const card = html.slice(from, html.indexOf('</li>', from));
    expect(card).not.toContain('data-mailbox');
  });
});
