// Admin → Contacts: one row per email from what the site already keeps, the owner's status and notes,
// message copies from the shared contact service, and the privacy rules (90-day messages, deletion).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const c = await import('@/lib/contacts');
const { POST: copy } = await import('@/app/api/contact/copy/route');
const { PUT: putStatus } = await import('@/app/api/admin/contacts/route');
const { POST: postNote } = await import('@/app/api/admin/contacts/notes/route');
const { DELETE: deleteNoteRoute } = await import('@/app/api/admin/contacts/notes/[id]/route');
const { POST: postRead } = await import('@/app/api/admin/contacts/read/route');
const { purgeExpiredData } = await import('@/lib/retention');
const { deleteDataByEmail } = await import('@/lib/account-deletion');

const SECRET = 'x'.repeat(40);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  process.env.CONTACT_COPY_SECRET = SECRET;
  delete process.env.SITE;
  exec(`
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'lantern', 'Lantern', 40, 0);
    INSERT INTO customers (id, name, email, created_at) VALUES
      (1, 'Avery Rose', 'Avery@Example.com', '2026-10-01 10:00:00'),
      (2, 'Kai', 'kai@example.com', '2026-11-01 10:00:00'),
      (3, 'Deleted customer', 'deleted-3@deleted.invalid', '2026-09-01 10:00:00');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at) VALUES
      (1, 1, 'delivered', 80, '2026-10-02 10:00:00'),
      (2, 1, 'cancelled', 20, '2026-10-03 10:00:00'),
      (3, 3, 'delivered', 15, '2026-09-02 10:00:00');
    INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, created_at) VALUES
      (1, 1, 5, 'Lovely', 'Avery R.', '2026-10-20 10:00:00');
    INSERT INTO stock_notifications (product_id, email, created_at, confirmed_at) VALUES
      (900, 'sam@example.com', '2026-11-05 10:00:00', '2026-11-05 10:05:00');
    INSERT INTO stock_notifications (product_id, email, created_at) VALUES (900, 'bot@example.com', '2026-11-06 10:00:00');
  `);
});

const copyReq = (body: unknown, secret = SECRET) =>
  copy(
    new Request('http://localhost/api/contact/copy', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lhd-contact-copy': secret },
      body: JSON.stringify(body),
    })
  );
const message = (over: Record<string, unknown> = {}) => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  // lhd-contact's own name for 4U3D's form (lib/sites.ts contactForm), kept as 3d4u after the site key's rename.
  site: '3d4u',
  name: 'Mo',
  email: 'mo@example.com',
  message: 'Could you repair a broken hinge?',
  page: 'https://4u3d.lefthanddev.com/custom',
  answers: [{ label: 'What is this about', value: 'A repair or replacement part' }],
  ...over,
});
const admin = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });

describe('the people list', () => {
  it('has one row per address from customers, orders, reviews, confirmed restocks and messages', async () => {
    await c.saveCopy(db(), { id: 'm-000000001', name: 'Avery', email: 'avery@example.com', message: 'Hello there!', page: null, answers: [] });
    const people = await c.listPeople(db());
    expect(people.map((p) => p.email).sort()).toEqual(['avery@example.com', 'kai@example.com', 'sam@example.com']);
    const avery = people.find((p) => p.email === 'avery@example.com')!;
    expect(avery).toMatchObject({ orders: 1, spent: 80, reviews: 1, messages: 1, unread: 1, status: 'customer', statusSet: false });
    expect(people.find((p) => p.email === 'kai@example.com')).toMatchObject({ orders: 0, status: 'new' });
  });

  it('leaves out deleted accounts and unconfirmed restock sign-ups', async () => {
    const emails = (await c.listPeople(db())).map((p) => p.email);
    expect(emails.some((e) => e.startsWith('deleted-'))).toBe(false);
    expect(emails).not.toContain('bot@example.com');
  });

  it('searches by name or email and filters by status and unread', async () => {
    expect((await c.listPeople(db(), { q: 'AVERY' })).map((p) => p.email)).toEqual(['avery@example.com']);
    expect((await c.listPeople(db(), { q: 'rose' })).map((p) => p.email)).toEqual(['avery@example.com']);
    expect((await c.listPeople(db(), { status: 'customer' })).map((p) => p.email)).toEqual(['avery@example.com']);
    await c.setStatus(db(), 'Kai@example.com ', 'talking');
    expect((await c.listPeople(db(), { status: 'talking' })).map((p) => p.email)).toEqual(['kai@example.com']);
    expect(await c.listPeople(db(), { status: 'unread' })).toEqual([]);
  });

  it('a person URL key round-trips and refuses junk', () => {
    const k = c.contactKey(' Avery@Example.com');
    expect(k).not.toContain('@');
    expect(c.emailFromKey(k)).toBe('avery@example.com');
    expect(c.emailFromKey('!!!')).toBeNull();
    expect(c.initials('Avery Rose Smith', 'a@x.com')).toBe('AR');
    expect(c.initials('', 'kai@x.com')).toBe('K');
  });

  it("a person's page shows their history newest first, and nothing for strangers", async () => {
    const d = await c.getPerson(db(), 'avery@example.com');
    expect(d?.timeline.map((t) => t.kind)).toEqual(['review', 'order', 'order']);
    expect(await c.getPerson(db(), 'nobody@example.com')).toBeNull();
    expect(await c.getPerson(db(), 'deleted-3@deleted.invalid')).toBeNull();
  });
});

describe('copies from the contact service', () => {
  it("is hidden without the right secret, or when the Worker hasn't got one", async () => {
    expect((await copyReq(message(), 'y'.repeat(40))).status).toBe(404);
    process.env.CONTACT_COPY_SECRET = 'short';
    expect((await copyReq(message(), 'short')).status).toBe(404);
    expect(rows('SELECT * FROM contact_messages')).toHaveLength(0);
  });

  it("stores a message for this site's form once, with its answers", async () => {
    const r = await copyReq(message());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, stored: true });
    expect(await (await copyReq(message())).json()).toEqual({ ok: true, stored: false });
    const [m] = rows<{ email: string; answers: string; read_at: string | null }>('SELECT * FROM contact_messages');
    expect(m.email).toBe('mo@example.com');
    expect(JSON.parse(m.answers)).toEqual([{ label: 'What is this about', value: 'A repair or replacement part' }]);
    expect(m.read_at).toBeNull();
    expect(await c.countUnread(db())).toBe(1);
  });

  it("refuses another site's message and bad input", async () => {
    expect((await copyReq(message({ site: 'publish' }))).status).toBe(400);
    expect((await copyReq(message({ email: 'not-an-email' }))).status).toBe(422);
    expect((await copyReq(message({ id: 'x' }))).status).toBe(422);
    expect((await copyReq(message({ message: 'y'.repeat(5001) }))).status).toBe(422);
    expect((await copyReq(message({ answers: [{ label: 'a', value: 'b'.repeat(121) }] }))).status).toBe(422);
    expect(rows('SELECT * FROM contact_messages')).toHaveLength(0);
  });
});

describe('the admin routes', () => {
  it('set a status, add and delete notes, and mark messages read', async () => {
    await copyReq(message());
    expect((await putStatus(admin('/api/admin/contacts', 'PUT', { email: 'MO@example.com', status: 'talking' }))).status).toBe(200);
    expect((await putStatus(admin('/api/admin/contacts', 'PUT', { email: 'mo@example.com', status: 'vip' }))).status).toBe(400);
    expect(rows('SELECT email, status FROM contact_people')).toEqual([{ email: 'mo@example.com', status: 'talking' }]);

    const added = await postNote(admin('/api/admin/contacts/notes', 'POST', { email: 'mo@example.com', body: '  Wants it by June  ' }));
    const { data } = (await added.json()) as { data: { id: number } };
    expect((await postNote(admin('/api/admin/contacts/notes', 'POST', { email: 'mo@example.com', body: '   ' }))).status).toBe(400);
    expect((await postNote(admin('/api/admin/contacts/notes', 'POST', { email: 'mo@example.com', body: 'n'.repeat(c.NOTE_MAX + 1) }))).status).toBe(400);
    expect((await c.getPerson(db(), 'mo@example.com'))?.notes.map((n) => n.body)).toEqual(['Wants it by June']);

    expect((await postRead(admin('/api/admin/contacts/read', 'POST', { email: 'mo@example.com' }))).status).toBe(200);
    expect(await c.countUnread(db())).toBe(0);

    const del = await deleteNoteRoute(admin(`/api/admin/contacts/notes/${data.id}`, 'DELETE'), { params: Promise.resolve({ id: String(data.id) }) });
    expect(del.status).toBe(200);
    expect(rows('SELECT * FROM contact_notes')).toHaveLength(0);
  });

  it('refuse other origins', async () => {
    const req = new Request('http://localhost/api/admin/contacts', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ email: 'kai@example.com', status: 'closed' }) });
    expect((await putStatus(req)).status).toBe(403);
  });
});

describe('privacy', () => {
  it('the cleanup deletes messages after 90 days, and notes once nothing else about the person is left', async () => {
    exec(`
      INSERT INTO contact_messages (name, email, message, created_at) VALUES
        ('Old', 'old@example.com', 'hi there!', datetime('now', '-91 days')),
        ('Recent', 'recent@example.com', 'hi there!', datetime('now', '-89 days'));
      INSERT INTO contact_notes (email, body, created_at) VALUES
        ('old@example.com', 'gone', datetime('now', '-120 days')),
        ('kai@example.com', 'customer: kept', datetime('now', '-120 days')),
        ('recent@example.com', 'still writing', datetime('now', '-120 days')),
        ('old@example.com', 'too new to purge', datetime('now', '-10 days'));
      INSERT INTO contact_people (email, status, updated_at) VALUES
        ('old@example.com', 'closed', datetime('now', '-200 days')),
        ('ghost@example.com', 'closed', datetime('now', '-200 days'));
    `);
    const r = await purgeExpiredData(db());
    expect(r.contactMessages).toBe(1);
    expect(r.contactNotes).toBe(1);
    expect(rows<{ body: string }>('SELECT body FROM contact_notes ORDER BY body').map((n) => n.body)).toEqual(['customer: kept', 'still writing', 'too new to purge']);
    // old@ still has a recent note, so its status stays with it; ghost@ has nothing and goes.
    expect(rows<{ email: string }>('SELECT email FROM contact_people').map((p) => p.email)).toEqual(['old@example.com']);
  });

  it("deleting someone's data removes their messages, notes and status", async () => {
    await copyReq(message());
    await c.addNote(db(), 'mo@example.com', 'note');
    await c.setStatus(db(), 'mo@example.com', 'talking');
    const res = await deleteDataByEmail(db(), ' MO@example.com ');
    expect(res).toMatchObject({ ok: true });
    for (const t of ['contact_messages', 'contact_notes', 'contact_people']) expect(rows(`SELECT * FROM ${t}`)).toHaveLength(0);
  });

  it('the privacy page states the windows from lib/retention', () => {
    const page = readFileSync(path.join(process.cwd(), 'components/policies/PrivacyBody.tsx'), 'utf8');
    expect(page).toContain('{RETENTION_DAYS.contactMessages} days');
    expect(page).toContain('{RETENTION_DAYS.orphanContactNotes} days');
    expect(page).not.toMatch(/does not keep a copy;/);
  });
});
