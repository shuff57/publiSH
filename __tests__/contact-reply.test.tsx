// Admin → Messages: the inbox, one person's conversation, and answering from it (lib/contact-replies.ts,
// app/api/admin/contacts/reply). The answer is emailed first and kept second, and only people who got in touch get one.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

// Its own page to draw into: happy-dom as the whole environment would drop the Origin header the route checks.
const document = new Window().document as unknown as Document;
let sqlite: DatabaseSync;
let session: unknown;
type Mail = { to: string; replyTo?: string | null; subject: string; text: string; html: string; kind: string };
const sent: Mail[] = [];
let outcome: { success: boolean; error: string | null; attempted?: boolean } = { success: true, error: null };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
let listBroken = false;
vi.mock('@/lib/contact-replies', async (orig) => {
  const real = await orig<typeof import('@/lib/contact-replies')>();
  return { ...real, listThreads: async (...a: Parameters<typeof real.listThreads>) => { if (listBroken) throw new Error('no list'); return real.listThreads(...a); } };
});
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/transport', async (orig) => ({ ...(await orig<typeof import('@/lib/email/transport')>()), sendEmail: async (m: Mail) => { sent.push(m); return outcome; } }));
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), useRouter: () => ({ refresh: () => {} }) }));

const c = await import('@/lib/contacts');
const { countToAnswer, listReplies, listThreads, needsAnswer, waitingFirst, REPLY_MARK, REPLY_MAX, REPLIES_A_DAY } = await import('@/lib/contact-replies');
const { POST } = await import('@/app/api/admin/contacts/reply/route');
const { default: Inbox } = await import('@/app/(admin)/admin/contacts/page');
const { default: Conversation } = await import('@/app/(admin)/admin/contacts/[key]/page');
const { purgeExpiredData } = await import('@/lib/retention');
const { deleteDataByEmail } = await import('@/lib/account-deletion');

const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const reply = (body: unknown, origin = 'http://localhost') =>
  POST(new Request('http://localhost/api/admin/contacts/reply', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) }));
const draw = (el: React.ReactElement) => { document.body.innerHTML = renderToStaticMarkup(el); return document.body.textContent!.replace(/\s+/g, ' '); };
const wrote = (name: string, email: string, text: string, ago: string, read = false) =>
  sqlite.prepare(`INSERT INTO contact_messages (name, email, message, created_at, read_at) VALUES (?, ?, ?, datetime('now', ?), ${read ? 'CURRENT_TIMESTAMP' : 'NULL'})`).run(name, email, text, ago);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  sent.length = 0;
  outcome = { success: true, error: null };
  wrote('Robin Hale', 'robin@example.com', 'Do you make <b>wedding</b> candles?', '-2 days');
});

describe('answering', () => {
  it('emails the person, with the owner’s address to answer to and their own words below, then keeps a copy', async () => {
    exec("UPDATE shop_settings SET maker_email = 'owner@example.com'");
    const res = await reply({ email: ' Robin@Example.com', body: '  Yes!\r\nHow many would you like?  ' });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'robin@example.com', kind: 'contact_reply', replyTo: 'owner@example.com' });
    expect(sent[0].text).toContain('Yes!\nHow many would you like?');
    expect(sent[0].text).toContain('> Do you make <b>wedding</b> candles?');
    expect(sent[0].subject).toMatch(/^Your message to /);
    expect(sent[0].html).toContain('Do you make &lt;b&gt;wedding&lt;/b&gt; candles?');
    expect((await listReplies(db(), 'robin@example.com')).map((r) => r.body)).toEqual(['Yes!\nHow many would you like?']);
    expect(await c.countUnread(db())).toBe(0);
  });

  it('never goes out without somewhere a person will read the answer to it', async () => {
    await reply({ email: 'robin@example.com', body: 'Yes' });
    expect(sent[0].replyTo).toMatch(/@/);
  });

  it('keeps nothing when the email did not go, and says whether it is safe to press Send again', async () => {
    outcome = { success: false, error: 'x', attempted: false };
    const no = await reply({ email: 'robin@example.com', body: 'Yes' });
    expect(no.status).toBe(502);
    expect(((await no.json()) as { error: string }).error).toMatch(/was not sent. Try again/);
    outcome = { success: false, error: 'x', attempted: true };
    expect(((await (await reply({ email: 'robin@example.com', body: 'Yes' })).json()) as { error: string }).error).toMatch(/not sure/);
    expect(await listReplies(db(), 'robin@example.com')).toEqual([]);
  });

  it('refuses strangers, people who only joined the email list, empty and very long answers, and other sites', async () => {
    exec("INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES ('list@example.com', CURRENT_TIMESTAMP)");
    expect((await reply({ email: 'stranger@example.com', body: 'Buy my candles' })).status).toBe(404);
    expect((await reply({ email: 'list@example.com', body: 'Buy my candles' })).status).toBe(404);
    expect((await reply({ email: 'robin@example.com', body: ' \u0002 ' })).status).toBe(400);
    expect((await reply({ email: 'robin@example.com', body: 'y'.repeat(REPLY_MAX + 1) })).status).toBe(400);
    expect((await reply({ email: 'robin@example.com', body: 'Hi' }, 'https://evil.example')).status).toBe(403);
    session = { user: { role: 'customer' } };
    expect((await reply({ email: 'robin@example.com', body: 'Hi' })).status).toBeGreaterThanOrEqual(401);
    expect(sent).toEqual([]);
  });

  it('stops at a day’s worth of answers', async () => {
    const add = sqlite.prepare('INSERT INTO contact_notes (email, body) VALUES (?, ?)');
    for (let i = 0; i < REPLIES_A_DAY; i++) add.run('robin@example.com', `${REPLY_MARK}hi`);
    expect((await reply({ email: 'robin@example.com', body: 'One more' })).status).toBe(429);
    expect(sent).toEqual([]);
  });
});

describe('an answer is not a private note', () => {
  it('stays out of the notes, and a typed note can never pass for one', async () => {
    await reply({ email: 'robin@example.com', body: 'Yes' });
    await c.addNote(db(), 'robin@example.com', `${REPLY_MARK}Wants blue`);
    expect((await c.getPerson(db(), 'robin@example.com'))!.notes.map((n) => n.body)).toEqual(['Wants blue']);
    expect((await c.listPeople(db(), {})).find((p) => p.email === 'robin@example.com')!.notes).toBe(1);
    expect((await listReplies(db(), 'robin@example.com')).map((r) => r.body)).toEqual(['Yes']);
  });

  it('goes with the messages after 90 days, and with a deletion request', async () => {
    const add = sqlite.prepare("INSERT INTO contact_notes (email, body, created_at) VALUES ('robin@example.com', ?, datetime('now', ?))");
    add.run(`${REPLY_MARK}old`, '-91 days');
    add.run(`${REPLY_MARK}new`, '-1 day');
    add.run('a note', '-91 days');
    expect((await purgeExpiredData(db())).contactReplies).toBe(1);
    expect((await listReplies(db(), 'robin@example.com')).map((r) => r.body)).toEqual(['new']);
    expect((await c.getPerson(db(), 'robin@example.com'))!.notes).toHaveLength(1);
    await deleteDataByEmail(db(), 'robin@example.com');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM contact_notes').all()).toEqual([{ n: 0 }]);
  });
});

describe('the inbox', () => {
  it('has one row per person, with the last words and who said them', async () => {
    wrote('Kai', 'kai@example.com', 'Is the class full?', '-1 hour');
    wrote('Robin Hale', 'Robin@Example.com', 'Older question', '-5 days', true);
    expect((await listThreads(db())).map((t) => [t.name, t.text, t.unread, t.answered])).toEqual([['Kai', 'Is the class full?', 1, false], ['Robin Hale', 'Do you make <b>wedding</b> candles?', 1, false]]);
    await reply({ email: 'robin@example.com', body: 'Yes, we do' });
    expect((await listThreads(db())).map((t) => [t.name, t.text, t.unread, t.answered])).toEqual([['Robin Hale', 'Yes, we do', 0, true], ['Kai', 'Is the class full?', 1, false]]);
    const text = draw(await Inbox({ searchParams: Promise.resolve({}) }));
    expect(text).toContain('You: Yes, we do');
    expect(document.querySelectorAll('li[data-waiting]')).toHaveLength(1);
    expect(document.querySelector('li[data-waiting]')!.textContent).toMatch(/Kai.*To answer/);
  });

  it('says who is still waiting, until the owner answers or says how it stands with them', async () => {
    exec("UPDATE contact_messages SET read_at = datetime('now')");
    draw(await Inbox({ searchParams: Promise.resolve({}) }));
    expect(document.querySelector('li')!.textContent).toContain('To answer');
    // Answered from their own mail: the owner sets the person to Talking, and the mark goes.
    await c.setStatus(db(), 'robin@example.com', 'talking');
    expect((await listThreads(db()))[0]).toMatchObject({ unread: 0, answered: false, settled: true });
    draw(await Inbox({ searchParams: Promise.resolve({}) }));
    expect(document.querySelector('li')!.textContent).not.toContain('To answer');
    // What they write after that is waiting again, whatever they are to the owner.
    wrote('Robin Hale', 'robin@example.com', 'My candle arrived broken', '+1 minute', true);
    expect((await listThreads(db()))[0]).toMatchObject({ answered: false, settled: false });
    draw(await Inbox({ searchParams: Promise.resolve({}) }));
    expect(document.querySelector('li')!.textContent).toContain('To answer');
    draw(await Conversation({ params: Promise.resolve({ key: c.contactKey('robin@example.com') }) }));
    expect(document.querySelector('form')!.textContent).toContain('No answer needed');
  });

  it('puts whoever has waited longest on top, counted from their first words nobody answered', async () => {
    sqlite.exec('DELETE FROM contact_messages');
    wrote('Robin Hale', 'robin@example.com', 'First question', '-6 days');
    wrote('Kai', 'kai@example.com', 'Is the class full?', '-5 days');
    wrote('Robin Hale', 'robin@example.com', 'Are you there?', '-1 day');
    wrote('Sam', 'sam@example.com', 'Hello', '-4 days');
    const order = async (max?: number) => waitingFirst(await listThreads(db(), max)).map((t) => t.name);
    expect(await order()).toEqual(['Robin Hale', 'Kai', 'Sam']);
    draw(await Inbox({ searchParams: Promise.resolve({}) }));
    expect([...document.querySelectorAll('li')].map((li) => li.textContent!.match(/Robin Hale|Kai|Sam/)![0])).toEqual(['Robin Hale', 'Kai', 'Sam']);
    expect(document.querySelector('li')!.textContent).toContain('Waiting 6 days');
    // A list too long to show whole leaves out the shortest wait, never the longest.
    expect(await order(2)).toEqual(['Robin Hale', 'Kai']);
    // Answered, then they write again: they wait from then on.
    await reply({ email: 'robin@example.com', body: 'Yes' });
    wrote('Robin Hale', 'robin@example.com', 'Thank you! One more thing', '+1 minute');
    expect(await order()).toEqual(['Kai', 'Sam', 'Robin Hale']);
  });

  it('counts everybody still waiting beside Messages, the same people the list marks', async () => {
    const same = async (n: number) => {
      expect(await countToAnswer(db())).toBe(n);
      expect((await listThreads(db())).filter(needsAnswer)).toHaveLength(n);
      draw(await Inbox({ searchParams: Promise.resolve({}) }));
      expect([...document.querySelectorAll('li')].filter((li) => li.textContent!.includes('To answer'))).toHaveLength(n);
    };
    wrote('Kai', 'kai@example.com', 'Is the class full?', '-1 hour');
    wrote('Kai', ' Kai@Example.com ', 'Hello?', '-30 minutes');
    wrote('Bo', 'bo@example.com', 'Thank you!', '-20 minutes');
    await same(3);
    // Opening them is not answering them.
    exec("UPDATE contact_messages SET read_at = datetime('now')");
    await same(3);
    await reply({ email: 'robin@example.com', body: 'Yes' });
    await same(2);
    // "No answer needed" (ReplyBox.tsx).
    await c.setStatus(db(), 'bo@example.com', 'talking');
    await same(1);
    wrote('Bo', 'bo@example.com', 'One more thing', '+1 minute');
    await same(2);
  });

  it('says what will show up when nobody has written, and keeps everyone else one press away', async () => {
    exec('DELETE FROM contact_messages');
    expect(draw(await Inbox({ searchParams: Promise.resolve({}) }))).toContain('No messages yet');
    expect(document.querySelector('a[href="/admin/contacts?view=people"]')!.textContent).toBe('Address book');
    // The page is named once: no tab beside the title that leads back to the same place.
    expect(document.querySelector('h1')!.textContent).toBe('Messages');
    expect(document.querySelector('[aria-current="page"]')).toBeNull();
  });
});

describe('one conversation', () => {
  const open = async (email: string) => draw(await Conversation({ params: Promise.resolve({ key: c.contactKey(email) }) }));

  it('reads oldest to newest with the answer box below, and the rest folded away', async () => {
    await reply({ email: 'robin@example.com', body: 'Yes, we do' });
    wrote('Robin Hale', 'robin@example.com', 'Great, two please', '+1 minute');
    await open('robin@example.com');
    expect([...document.querySelectorAll('ol li')].map((li) => li.querySelector('strong')!.textContent + ': ' + li.querySelectorAll('p')[1].textContent)).toEqual([
      'Robin Hale: Do you make <b>wedding</b> candles?', 'You: Yes, we do', 'Robin Hale: Great, two please',
    ]);
    expect(document.querySelector('form label')!.textContent).toBe('Answer Robin');
    expect(document.querySelector('details')!.hasAttribute('open')).toBe(false);
  });

  it('offers no box for someone who only joined the email list', async () => {
    exec("INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES ('list@example.com', CURRENT_TIMESTAMP)");
    await open('list@example.com');
    expect([...document.querySelectorAll('label')].some((l) => /^(Answer|Write to)/.test(l.textContent!))).toBe(false);
  });
});

describe('who waits next, on one person’s page', () => {
  /** What the page hands the answer box: a person, null for "nobody", undefined for "not known". */
  const next = async () => {
    const find = (n: unknown): unknown[] => Array.isArray(n) ? n.flatMap(find) : n && typeof n === 'object' && 'props' in n
      ? [...('answeredAs' in (n as { props: object }).props ? [(n as { props: { next: unknown } }).props.next] : []), ...find((n as { props: { children?: unknown } }).props.children)] : [];
    const found = find(await Conversation({ params: Promise.resolve({ key: c.contactKey('robin@example.com') }) }));
    expect(found).toHaveLength(1);
    return found[0];
  };
  it('is the next person, nobody, or not known when the list could not be read', async () => {
    expect(await next()).toBeNull();
    wrote('Kai Moreno', 'kai@example.com', 'Are you open on Sunday?', '-1 days');
    expect(await next()).toEqual({ key: c.contactKey('kai@example.com'), name: 'Kai Moreno' });
    listBroken = true;
    try { expect(await next()).toBeUndefined(); } finally { listBroken = false; }
  });
});
