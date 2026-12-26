// Email campaigns, step 3 PR B: the JMAP sender (lib/campaign-sender.ts, lib/jmap.ts) against a fake server, and bounce
// and complaint polling (lib/campaign-bounces.ts). The credential only ever goes to the configured server; failures are
// retryable only when nothing could have been submitted; errors are fixed codes; forged reports do nothing.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';
// The board's records-green answer names the mail domain; the run sends only From that domain: this file's sender
// sends From news@news.testclub.example.
const FROM_DOMAIN = 'news.testclub.example';
// The board always sends a green domain with its hour and day shares, each stamped for the UTC hour and day it is for
// (the run passes its own time); a test that isn't about the shares gets room.
const openShare = (now: Date) => ({ mailCap: 200, mailHourFor: now.toISOString().slice(0, 13), mailDay: 100000, mailDayFor: now.toISOString().slice(0, 10) });

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const flags = vi.hoisted(() => ({ ready: true }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: flags.ready }; } };
});

const cs = await import('@/lib/campaign-sender');
const bounces = await import('@/lib/campaign-bounces');
const run = await import('@/lib/campaign-run');
const sup = await import('@/lib/email-suppression');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const ORIGIN = 'https://testclub.example';
const MAIL = 'https://mail.testclub.example';
const TOKEN = 'app-password-'.padEnd(32, 'z');
const ENV = { MAIL_SEND_TOKEN: TOKEN, MAIL_JMAP_URL: MAIL, MAIL_FROM: 'news@news.testclub.example', NEXT_PUBLIC_SITE_URL: ORIGIN };
const db = () => d1(sqlite);
const q = <T,>(sql: string) => sqlite.prepare(sql).all() as T[];
let key: string;

type Inbox = { id: string; to: string[]; parts: { type: string; partId: string; blobId: string; text: string; inline?: boolean; size?: number }[]; keywords?: Record<string, boolean>; receivedAt?: string; box?: 'junk' };

/** A fake JMAP server: records every request; behaviour switches per test. */
function server(o: { inbox?: Inbox[]; submit?: 'ok' | string; apiStatus?: number; apiThrows?: boolean; sessionStatus?: number; sessionThrows?: boolean; apiUrl?: string; downloadUrl?: string; identities?: { id: string; email: string }[]; destroyOk?: boolean; prepStatus?: number; downloadStatus?: number; markOk?: boolean; noJunk?: boolean; undo?: 'pending' | 'final' | 'canceled' | 'omit'; getUndo?: string; createStatus?: Record<string, unknown>; getStatus?: Record<string, unknown> | 'fails'; wellKnown?: 'direct' | { status: number; location?: string }; sessionPathStatus?: number; apiBody?: Record<string, unknown> } = {}) {
  const calls: { url: string; method: string; auth: string | null; redirect?: string; body?: { methodCalls: [string, Record<string, unknown>, string][] } }[] = [];
  const inbox = [...(o.inbox ?? [])];
  let lastIds: string[] = [];
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: init.method ?? 'GET', auth: headers.Authorization ?? null, redirect: init.redirect, body });
    const sessionBody = () => Response.json({ apiUrl: o.apiUrl ?? `${MAIL}/jmap/api`, downloadUrl: o.downloadUrl ?? `${MAIL}/jmap/download/{accountId}/{blobId}/{name}?type={type}`, primaryAccounts: { 'urn:ietf:params:jmap:mail': 'acc1' } });
    if (url === `${MAIL}/.well-known/jmap`) {
      if (o.sessionThrows) throw new TypeError('connect ECONNREFUSED');
      if (o.sessionStatus) return new Response('down', { status: o.sessionStatus });
      if (o.wellKnown === 'direct') return sessionBody();
      // Like Stalwart (Phase 3, live and lab): a 307 to /jmap/session, credentials or not.
      const w = o.wellKnown ?? { status: 307, location: '/jmap/session' };
      return new Response(null, { status: w.status, headers: w.location === undefined ? {} : { Location: w.location } });
    }
    if (url === `${MAIL}/jmap/session` || url === `${MAIL}/jmap/session2`) {
      if (o.sessionPathStatus) return new Response(null, { status: o.sessionPathStatus, headers: { Location: '/jmap/session2' } });
      return sessionBody();
    }
    if (url.startsWith(`${MAIL}/jmap/download/`)) {
      if (o.downloadStatus) return new Response('busy', { status: o.downloadStatus });
      const blobId = decodeURIComponent(url.split('/')[6]);
      const part = inbox.flatMap((m) => m.parts).find((p) => p.blobId === blobId);
      return part ? new Response(part.text) : new Response('nope', { status: 404 });
    }
    if (url === `${MAIL}/jmap/api`) {
      if (o.apiThrows && body.methodCalls.some((c: [string]) => c[0] === 'EmailSubmission/set')) throw new TypeError('socket hang up');
      if (o.apiStatus && body.methodCalls.some((c: [string]) => c[0] === 'EmailSubmission/set'))
        return o.apiBody ? Response.json(o.apiBody, { status: o.apiStatus }) : new Response('<html>busy secret-detail</html>', { status: o.apiStatus });
      if (o.prepStatus && body.methodCalls.some((c: [string]) => c[0] === 'Identity/get')) return new Response('busy', { status: o.prepStatus });
      const responses = body.methodCalls.map(([name, args, id]: [string, Record<string, unknown>, string]) => {
        switch (name) {
          case 'Identity/get':
            return [name, { list: o.identities ?? [{ id: 'id1', email: 'news@news.testclub.example' }] }, id];
          case 'Mailbox/get':
            return [name, { list: [{ id: 'mb-sent', role: 'sent' }, { id: 'mb-in', role: 'inbox' }, ...(o.noJunk ? [] : [{ id: 'mb-junk', role: 'junk' }])] }, id];
          case 'Email/set':
            if (args.update) {
              const upd = args.update as Record<string, Record<string, boolean>>;
              if (o.markOk === false) return [name, { notUpdated: Object.fromEntries(Object.keys(upd).map((k) => [k, { type: 'serverFail' }])) }, id];
              for (const [mid, patch] of Object.entries(upd)) {
                const m = inbox.find((x) => x.id === mid);
                if (m) for (const [k, v] of Object.entries(patch)) if (k.startsWith('keywords/')) m.keywords = { ...(m.keywords ?? {}), [k.slice(9)]: v };
              }
              return [name, { updated: Object.fromEntries(Object.keys(upd).map((k) => [k, null])) }, id];
            }
            if (args.destroy) {
              const ids = args.destroy as string[];
              if (o.destroyOk === false) return [name, { notDestroyed: Object.fromEntries(ids.map((i) => [i, { type: 'serverFail' }])) }, id];
              for (const i of ids) inbox.splice(inbox.findIndex((m) => m.id === i), 1);
              return [name, { destroyed: ids }, id];
            }
            return [name, { created: { m: { id: 'e1' } } }, id];
          case 'EmailSubmission/set':
            return !o.submit || o.submit === 'ok'
              ? [name, { created: { s: { id: 's1', ...(o.undo === 'omit' ? {} : { undoStatus: o.undo ?? 'pending' }), ...(o.createStatus ? { deliveryStatus: o.createStatus } : {}) } } }, id]
              : [name, { notCreated: { s: { type: o.submit, description: 'secret-detail from the server' } } }, id];
          case 'EmailSubmission/get':
            if (o.getStatus === 'fails') return ['error', { type: 'serverFail' }, id];
            return [name, { list: [{ id: 's1', undoStatus: o.getUndo ?? (o.undo === 'omit' ? 'pending' : o.undo ?? 'pending'), ...(o.getStatus ? { deliveryStatus: o.getStatus } : {}) }] }, id];
          case 'Email/query': {
            type Cond = { inMailbox?: string; notKeyword?: string };
            const f = args.filter as Cond & { operator?: string; conditions?: Cond[] };
            (globalThis as { lastQuery?: unknown }).lastQuery = f;
            const conds = f.operator === 'OR' ? f.conditions ?? [] : [f];
            const lim = Number(args.limit ?? 100);
            const boxOf = (m: Inbox) => (m.box === 'junk' ? 'mb-junk' : 'mb-in');
            lastIds = inbox
              .filter((m) => conds.some((c) => (!c.inMailbox || c.inMailbox === boxOf(m)) && (!c.notKeyword || !m.keywords?.[c.notKeyword])))
              .slice(0, lim)
              .map((m) => m.id);
            return [name, { ids: lastIds }, id];
          }
          case 'Email/get':
            (globalThis as { lastGet?: unknown }).lastGet = args;
            return [
              name,
              {
                // Exactly the messages the query named (its #ids back-reference).
                list: lastIds.map((mid) => inbox.find((m) => m.id === mid)!).filter(Boolean).map((m) => ({
                  id: m.id,
                  to: m.to.map((email) => ({ email })),
                  receivedAt: m.receivedAt ?? '2027-01-02T01:00:00Z',
                  bodyStructure: { type: 'multipart/report', subParts: [{ partId: 'p0', type: 'text/plain', size: 10 }, ...m.parts.map((p) => ({ partId: p.partId, blobId: p.blobId, type: p.type, size: p.size ?? p.text.length }))] },
                })),
              },
              id,
            ];
          default:
            return ['error', { type: 'unknownMethod' }, id];
        }
      });
      return Response.json({ methodResponses: responses });
    }
    throw new Error(`unexpected request to ${url}`);
  }) as unknown as typeof fetch;
  return { fetcher, calls, inbox };
}

const msg = (to = 'a@x.example') => ({ to, from: { email: 'news@news.testclub.example', name: 'Test Club' }, subject: 'Hello', html: '<p>Hi</p>', text: 'Hi', headers: { 'List-Unsubscribe': '<https://testclub.example/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }, messageId: 'send-1-aaaaaaaaaaaa.1@news.testclub.example', replyTo: 'hello@testclub.example' });
const sender = (s: ReturnType<typeof server>) => cs.campaignSender(ENV, ORIGIN, 'Test Club', s.fetcher)!;

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  flags.ready = true;
  key = (await sup.suppressionKey(SECRET, 'testclub'))!;
});
afterEach(() => setSiteKey(undefined));

describe('the sender’s settings', () => {
  it('needs the secret, an https server and a From; nothing goes in the database', () => {
    expect(cs.senderConfig(ENV)).toMatchObject({ url: MAIL, user: 'news@news.testclub.example', from: { email: 'news@news.testclub.example' } });
    for (const [k, v] of [['MAIL_SEND_TOKEN', ''], ['MAIL_SEND_TOKEN', 'short'], ['MAIL_JMAP_URL', 'http://mail.testclub.example'], ['MAIL_JMAP_URL', 'https://u:p@mail.testclub.example'], ['MAIL_FROM', 'not an address'], ['MAIL_FROM', 'a@b.example\r\nBcc: x@y.example']])
      expect(cs.senderConfig({ ...ENV, [k]: v }), `${k}=${v}`).toBeNull();
    expect(cs.senderConfig({ ...ENV, MAIL_SEND_USER: 'sender-login' })!.user).toBe('sender-login');
    expect(cs.senderConfigured({})).toBe(false);
    expect(cs.senderConfigured(ENV)).toBe(true);
  });

  it('the From must be on the site’s own domain (a leading www. dropped); a site with no domain of its own can’t send', () => {
    expect(cs.campaignSender(ENV, ORIGIN)).not.toBeNull();
    expect(cs.campaignSender(ENV, 'https://www.testclub.example')).not.toBeNull();
    expect(cs.campaignSender(ENV, 'https://testclub.lefthanddev.com')).toBeNull();
    expect(cs.campaignSender({ ...ENV, MAIL_FROM: 'news@elsewhere.example' }, ORIGIN)).toBeNull();
    expect(cs.campaignSender({ ...ENV, MAIL_FROM: 'news@evil-testclub.example' }, ORIGIN)).toBeNull();
    expect(cs.campaignSender(ENV, null)).toBeNull();
    // A shared platform domain is never a site's own.
    expect(cs.campaignSender({ ...ENV, MAIL_FROM: 'news@testclub.lefthanddev.com' }, 'https://testclub.lefthanddev.com')).toBeNull();
    expect(cs.campaignSender({ ...ENV, MAIL_FROM: 'news@lefthanddev.com' }, 'https://lefthanddev.com')).toBeNull();
    expect(cs.campaignSender({ ...ENV, MAIL_FROM: 'news@testclub.shuff.workers.dev' }, 'https://testclub.shuff.workers.dev')).toBeNull();
  });
});

describe('sending one email', () => {
  it('one request: the email and its submission together, with its Message-ID, the account’s own envelope, Reply-To and List-Unsubscribe', async () => {
    const s = server();
    expect(await sender(s).send(msg())).toEqual({ ok: true });
    const api = s.calls.filter((c) => c.url === `${MAIL}/jmap/api`);
    const sendCall = api.find((c) => c.body!.methodCalls.some((m) => m[0] === 'EmailSubmission/set'))!;
    const [emailSet, submit] = sendCall.body!.methodCalls;
    const m = (emailSet[1].create as Record<string, Record<string, unknown>>).m;
    expect(m).toMatchObject({
      mailboxIds: { 'mb-sent': true },
      from: [{ email: 'news@news.testclub.example', name: 'Test Club' }],
      to: [{ email: 'a@x.example' }],
      replyTo: [{ email: 'hello@testclub.example' }],
      subject: 'Hello',
      messageId: ['send-1-aaaaaaaaaaaa.1@news.testclub.example'],
      'header:List-Unsubscribe:asText': '<https://testclub.example/u>',
      'header:List-Unsubscribe-Post:asText': 'List-Unsubscribe=One-Click',
    });
    expect(submit[1]).toMatchObject({
      onSuccessDestroyEmail: ['#s'],
      create: { s: { emailId: '#m', identityId: 'id1', envelope: { mailFrom: { email: 'news@news.testclub.example' }, rcptTo: [{ email: 'a@x.example' }] } } },
    });
  });

  it('the credential goes only to the configured server, never follows a redirect by itself, and every request has a timeout', async () => {
    const s = server();
    await sender(s).send(msg());
    for (const c of s.calls) {
      expect(new URL(c.url).origin).toBe(MAIL);
      expect(c.redirect).toBe('manual');
      expect(c.auth).toBe(`Basic ${btoa(`news@news.testclub.example:${TOKEN}`)}`);
    }
    // A session pointing the API anywhere else is refused: nothing is sent there.
    const off = server({ apiUrl: 'https://collector.example/api' });
    expect(await sender(off).send(msg())).toMatchObject({ ok: false, error: 'session_off_origin' });
    expect(off.calls.every((c) => new URL(c.url).origin === MAIL)).toBe(true);
    // A download template whose host is a placeholder is refused at the session, before any download, even where a
    // placeholder value would turn it back into the configured host (the review's probe: server https://mail.x.example).
    const { JmapClient } = await import('@/lib/jmap');
    const reached: string[] = [];
    const probe = (async (u: string) => {
      reached.push(String(u));
      return String(u).endsWith('/.well-known/jmap')
        ? Response.json({ apiUrl: 'https://mail.x.example/api', downloadUrl: 'https://mail.{blobId}.example/{accountId}', primaryAccounts: { 'urn:ietf:params:jmap:mail': 'a' } })
        : new Response('x');
    }) as unknown as typeof fetch;
    const c = new JmapClient({ url: 'https://mail.x.example', user: 'u', token: TOKEN }, probe);
    expect(await c.getSession()).toMatchObject({ ok: false, error: 'session_off_origin' });
    expect(await c.download('evil.com/#', 'x')).toEqual({ ok: false, transient: true });
    expect(reached.every((u) => u.startsWith('https://mail.x.example/'))).toBe(true);
  });

  it('Phase 3: the well-known address redirects (307 to /jmap/session); one redirect is followed, only on the same https origin', async () => {
    // Stalwart's own answer, relative or absolute, and a server that answers it directly: all send.
    for (const wellKnown of [undefined, { status: 307, location: `${MAIL}/jmap/session` }, { status: 308, location: '/jmap/session' }, { status: 302, location: '../jmap/session' }, 'direct' as const]) {
      const s = server(wellKnown ? { wellKnown } : {});
      expect(await sender(s).send(msg())).toEqual({ ok: true });
      for (const c of s.calls) {
        expect(new URL(c.url).origin).toBe(MAIL);
        expect(c.redirect).toBe('manual');
      }
    }
    const one = server();
    await sender(one).send(msg());
    expect(one.calls.slice(0, 2).map((c) => c.url)).toEqual([`${MAIL}/.well-known/jmap`, `${MAIL}/jmap/session`]);
    // A relative Location resolves against the address that answered (RFC 3986), not the origin's root.
    const rel = server({ wellKnown: { status: 307, location: 'jmap/session' } });
    await sender(rel).send(msg());
    expect(rel.calls.slice(0, 2).map((c) => c.url)).toEqual([`${MAIL}/.well-known/jmap`, `${MAIL}/.well-known/jmap/session`]);
    // Anywhere else (another host, plain http, another port, a user@host trick), or no Location: refused, never fetched.
    for (const location of ['https://collector.example/jmap/session', 'http://mail.testclub.example/jmap/session', 'https://mail.testclub.example:8443/jmap/session', 'https://mail.testclub.example@collector.example/x', '//collector.example/x']) {
      const s = server({ wellKnown: { status: 307, location } });
      expect(await sender(s).send(msg())).toEqual({ ok: false, error: 'session_off_origin' });
      expect(s.calls.map((c) => c.url)).toEqual([`${MAIL}/.well-known/jmap`]);
    }
    expect(await sender(server({ wellKnown: { status: 307 } })).send(msg())).toEqual({ ok: false, error: 'session_off_origin' });
    // Only one: a second redirect is an error (retryable: nothing was sent).
    const twice = server({ sessionPathStatus: 307 });
    expect(await sender(twice).send(msg())).toEqual({ ok: false, error: 'session_http_307', retryable: true });
    expect(twice.calls.map((c) => c.url)).toEqual([`${MAIL}/.well-known/jmap`, `${MAIL}/jmap/session`]);
    // Any other status at the well-known address is not followed.
    expect(await sender(server({ wellKnown: { status: 304, location: '/jmap/session' } })).send(msg())).toEqual({ ok: false, error: 'session_http_304', retryable: true });
  });

  it('retryable only when nothing could have been submitted', async () => {
    expect(await sender(server({ sessionThrows: true })).send(msg())).toEqual({ ok: false, error: 'session_unreachable', retryable: true });
    expect(await sender(server({ sessionStatus: 500 })).send(msg())).toEqual({ ok: false, error: 'session_http_500', retryable: true });
    // Busy before anything is submitted (looking up the identity): retryable. On the submission itself, a 429 or a 400
    // JMAP "limit" comes only from Stalwart, before it reads the request (Phase 3): retryable. A 502, 503 or 504 may
    // come after the server took it (a restart, a proxy): uncertain, never retried.
    expect(await sender(server({ prepStatus: 503 })).send(msg())).toEqual({ ok: false, error: 'busy_503', retryable: true });
    expect(await sender(server({ apiStatus: 503 })).send(msg())).toEqual({ ok: false, error: 'busy_503' });
    expect(await sender(server({ apiStatus: 502 })).send(msg())).toEqual({ ok: false, error: 'http_502' });
    expect(await sender(server({ apiStatus: 504 })).send(msg())).toEqual({ ok: false, error: 'http_504' });
    expect(await sender(server({ apiStatus: 429 })).send(msg())).toEqual({ ok: false, error: 'busy_429', retryable: true });
    expect(await sender(server({ apiStatus: 400, apiBody: { type: 'urn:ietf:params:jmap:error:limit', limit: 'maxConcurrentRequests' } })).send(msg())).toEqual({ ok: false, error: 'busy_limit', retryable: true });
    // Review #83: only maxConcurrentRequests passes with time; any other limit never will: failed, not retried.
    for (const limit of ['maxSizeRequest', 'maxCallsInRequest', undefined])
      expect(await sender(server({ apiStatus: 400, apiBody: { type: 'urn:ietf:params:jmap:error:limit', ...(limit ? { limit } : {}) } })).send(msg()), String(limit)).toEqual({ ok: false, error: 'limit_exceeded' });
    // Any other 400 (or one without a JSON body) is not the limit: uncertain.
    expect(await sender(server({ apiStatus: 400, apiBody: { type: 'urn:ietf:params:jmap:error:notRequest' } })).send(msg())).toEqual({ ok: false, error: 'http_400' });
    expect(await sender(server({ apiStatus: 400 })).send(msg())).toEqual({ ok: false, error: 'http_400' });
    // Thrown or timed out after the request went: uncertain, never retried.
    expect(await sender(server({ apiThrows: true })).send(msg())).toEqual({ ok: false, error: 'request_uncertain' });
    expect(await sender(server({ apiStatus: 500 })).send(msg())).toEqual({ ok: false, error: 'http_500' });
    expect(await sender(server({ submit: 'forbiddenFrom' })).send(msg())).toEqual({ ok: false, error: 'submit_forbiddenFrom' });
    expect(await sender(server({ submit: 'somethingNew' })).send(msg())).toEqual({ ok: false, error: 'submit_refused' });
    // The server's own rate limit (it took nothing): back in the queue, the hour paused, and its draft deleted.
    const limited = server({ submit: 'rateLimit' });
    expect(await sender(limited).send(msg())).toEqual({ ok: false, error: 'submit_rateLimit', retryable: true });
    expect(limited.calls.flatMap((c) => c.body?.methodCalls ?? []).some((m) => m[0] === 'Email/set' && JSON.stringify(m[1].destroy) === '["e1"]')).toBe(true);
    expect(await sender(server({ identities: [{ id: 'x', email: 'other@testclub.example' }] })).send(msg())).toEqual({ ok: false, error: 'no_identity' });
    expect(await sender(server()).send({ ...msg(), from: { email: 'other@testclub.example', name: 'x' } })).toEqual({ ok: false, error: 'from_mismatch' });
  });

  it('Phase 3: a submission created but already final was turned away at RCPT, never queued: not counted as sent', async () => {
    const throttled = { 'a@x.example': { delivered: 'no', smtpReply: '452 4.4.5 Rate limit exceeded, try again later.', displayed: 'unknown' } };
    // 'pending': queued, even one the per-IP cap holds. No extra request.
    const pending = server({ undo: 'pending' });
    expect(await sender(pending).send(msg())).toEqual({ ok: true });
    expect(pending.calls.flatMap((c) => c.body?.methodCalls ?? []).some((m) => m[0] === 'EmailSubmission/get')).toBe(false);
    // Review #83: 'canceled', or an unknown value, never counts as sent. A create answer without undoStatus is read
    // back with EmailSubmission/get; still not readable, or not 'pending': not counted as sent, never retried.
    expect(await sender(server({ undo: 'canceled' })).send(msg())).toEqual({ ok: false, error: 'submit_final_unknown' });
    const omitted = server({ undo: 'omit' });
    expect(await sender(omitted).send(msg())).toEqual({ ok: true });
    expect(omitted.calls.flatMap((c) => c.body?.methodCalls ?? []).filter((m) => m[0] === 'EmailSubmission/get')).toHaveLength(1);
    expect(await sender(server({ undo: 'omit', getStatus: 'fails' })).send(msg())).toEqual({ ok: false, error: 'submit_final_unknown' });
    expect(await sender(server({ undo: 'omit', getUndo: 'canceled' })).send(msg())).toEqual({ ok: false, error: 'submit_final_unknown' });
    expect(await sender(server({ undo: 'omit', getUndo: 'final', getStatus: { 'a@x.example': { delivered: 'no', smtpReply: '452 4.4.5 later' } } })).send(msg())).toEqual({ ok: false, error: 'submit_deferred', retryable: true });
    // 'final' with a 4xx at RCPT (the 25-an-hour per recipient throttle): nothing went, back in the queue.
    expect(await sender(server({ undo: 'final', createStatus: throttled })).send(msg())).toEqual({ ok: false, error: 'submit_deferred', retryable: true });
    // The address on file may differ in letter case from the server's key.
    expect(await sender(server({ undo: 'final', createStatus: { 'A@X.example': throttled['a@x.example'] } })).send(msg())).toEqual({ ok: false, error: 'submit_deferred', retryable: true });
    // Its status left out of the create answer: read with EmailSubmission/get.
    const asked = server({ undo: 'final', getStatus: throttled });
    expect(await sender(asked).send(msg())).toEqual({ ok: false, error: 'submit_deferred', retryable: true });
    const get = asked.calls.flatMap((c) => c.body?.methodCalls ?? []).find((m) => m[0] === 'EmailSubmission/get');
    expect(get?.[1]).toMatchObject({ ids: ['s1'], properties: ['undoStatus', 'deliveryStatus'] });
    // A 5xx at RCPT: failed, not retried.
    expect(await sender(server({ undo: 'final', createStatus: { 'a@x.example': { delivered: 'no', smtpReply: '550 5.1.1 No such user' } } })).send(msg())).toEqual({ ok: false, error: 'submit_rcpt_refused' });
    // Finished because it was delivered or handed on at once: sent.
    for (const delivered of ['yes', 'queued', 'unknown']) expect(await sender(server({ undo: 'final', createStatus: { 'a@x.example': { delivered, smtpReply: '250 2.1.5 Queued' } } })).send(msg())).toEqual({ ok: true });
    // Final but nothing readable (the get fails, another recipient's status, no reply, an odd value): failed, never retried.
    for (const o of [
      { undo: 'final' as const, getStatus: 'fails' as const },
      { undo: 'final' as const },
      { undo: 'final' as const, createStatus: { 'b@x.example': throttled['a@x.example'] } },
      { undo: 'final' as const, createStatus: { 'a@x.example': { delivered: 'no' } } },
      { undo: 'final' as const, createStatus: { 'a@x.example': { delivered: 'no', smtpReply: '4.4.5 no code first' } } },
      { undo: 'final' as const, createStatus: { 'a@x.example': { delivered: 'maybe', smtpReply: '452 x' } } },
    ])
      expect(await sender(server(o)).send(msg())).toEqual({ ok: false, error: 'submit_final_unknown' });
  });

  it('errors are fixed codes: no server words, body or credential ever comes back or reaches the log', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.map(String).join(' ')));
    const outcomes = [await sender(server({ apiStatus: 503 })).send(msg()), await sender(server({ submit: 'forbiddenFrom' })).send(msg()), await sender(server({ apiThrows: true })).send(msg())];
    const all = JSON.stringify(outcomes) + logs.join('\n');
    expect(all).not.toMatch(/secret-detail|ECONNREFUSED|socket hang up|<html>/);
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(btoa(`news@news.testclub.example:${TOKEN}`));
    vi.restoreAllMocks();
  });

  it('guarded() refuses a bad envelope sender or Reply-To before the server sees it', async () => {
    const s = server();
    for (const bad of [{ messageId: 'b@x.example\r\nBcc: v@y.example' }, { messageId: '<b@x.example>' }, { messageId: 'no-at-sign' }, { replyTo: 'r@x.example\nBcc: v@y.example' }, { replyTo: 'Support <r@x.example>' }]) {
      expect((await sender(s).send({ ...msg(), ...bad })).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(s.calls.filter((c) => c.body?.methodCalls.some((m) => m[0] === 'EmailSubmission/set'))).toEqual([]);
  });
});

/** A sent campaign row for `email`, and its Message-ID (what a report about it carries in the original message). */
async function sentRow(email: string) {
  sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run(email, '2027-01-01 00:00:00');
  const cid = Number(sqlite.prepare(`INSERT INTO email_campaigns (subject, status, sent_count) VALUES ('News', 'sent', 1) RETURNING id`).all()[0].id);
  const sid = Number(sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, sent_at) VALUES (?, ?, ?, 'sent', '2027-01-02 00:30:00') RETURNING id`).all(cid, email, `h${email}`)[0].id);
  return { cid, sid, msgId: await bounces.sendMessageId(key, sid, cid, 'news@news.testclub.example') };
}
/** The original message a report returns: its headers (Phase 3: our bounce notices carry it). */
const original = (id: string, msgId: string) => ({ type: 'text/rfc822-headers', partId: 'p9', blobId: `o-${id}`, text: `From: Test Club <news@news.testclub.example>\nTo: someone\nMessage-ID: <${msgId}>\nSubject: News\n\n` });
/** A bounce notice (RFC 3464) about the send whose Message-ID is `msgId`; a remote 5xx refusal unless told otherwise. */
const dsn = (id: string, msgId: string, recipient: string, action = 'failed', status = '5.1.1', inline = true, diagnostic: string | null = 'smtp; 550 5.1.1 no such user'): Inbox => ({
  id,
  to: ['news@news.testclub.example'],
  parts: [
    { type: 'message/delivery-status', partId: 'p1', blobId: `b-${id}`, text: `Reporting-MTA: dns; smtp.lefthanddev.com\n\nFinal-Recipient: rfc822; ${recipient}\nAction: ${action}\nStatus: ${status}\n${diagnostic ? `Diagnostic-Code: ${diagnostic}\n` : ''}`, inline },
    original(id, msgId),
  ],
});
const arf = (id: string, msgId: string, rcptTo: string): Inbox => ({
  id,
  to: ['news@news.testclub.example'],
  parts: [
    { type: 'message/feedback-report', partId: 'p1', blobId: `b-${id}`, text: `Feedback-Type: abuse\nUser-Agent: Yahoo!\nVersion: 1\nOriginal-Mail-From: <news@news.testclub.example>\nOriginal-Rcpt-To: <${rcptTo}>\n` },
    original(id, msgId),
  ],
});

describe('bounces and complaints', () => {
  const poll = (s: ReturnType<typeof server>) => bounces.pollBounces(db(), sender(s).mailbox!, key);
  const fp = async (email: string) => (await sup.fingerprint(email, key))!;
  const reasonOf = async (email: string) => (sqlite.prepare('SELECT reason FROM email_suppressed WHERE email_hash = ?').all(await fp(email))[0] as { reason?: string } | undefined)?.reason ?? null;

  it('a hard bounce: counted once, fingerprinted, off the list, its rows gone, the message deleted', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ bounced: 1, deleted: 1 });
    expect(await reasonOf('a@x.example')).toBe('bounced');
    expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${r.cid}`)).toEqual([{ bounced_count: 1 }]);
    expect(q(`SELECT 1 FROM newsletter_subscribers`)).toEqual([]);
    expect(q(`SELECT 1 FROM email_sends`)).toEqual([]);
    expect(s.inbox).toEqual([]);
  });

  it('the same report twice (the delete failed) counts once', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example')], destroyOk: false });
    await poll(s);
    await poll(s);
    expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${r.cid}`)).toEqual([{ bounced_count: 1 }]);
  });

  it('a forged tag, or a real tag naming someone else, does nothing and is left where it is', async () => {
    const a = await sentRow('a@x.example');
    await sentRow('b@x.example');
    const forged = a.msgId.replace(/-([0-9a-f]{12})\./, '-000000000000.');
    // The right tag on another campaign's id, no tag at all, and a real tag naming someone else.
    const otherCampaign = a.msgId.replace(`.${a.cid}@`, `.${a.cid + 1}@`);
    const s = server({ inbox: [dsn('m1', forged, 'a@x.example'), dsn('m2', a.msgId, 'b@x.example'), dsn('m3', `send-${a.sid}@news.testclub.example`, 'a@x.example'), dsn('m4', otherCampaign, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ bounced: 0, left: 4, deleted: 0 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(q(`SELECT 1 FROM newsletter_subscribers`)).toHaveLength(2);
    expect(s.inbox).toHaveLength(4);
  });

  it('a delay notice is only deleted', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example', 'delayed', '4.4.1')] });
    expect(await poll(s)).toMatchObject({ bounced: 0, deleted: 1 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'sent' }]);
  });

  it('a complaint: complained, off the list; a later bounce doesn’t downgrade it', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [arf('m1', r.msgId, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ complained: 1, deleted: 1 });
    expect(await reasonOf('a@x.example')).toBe('complained');
    expect(q(`SELECT 1 FROM newsletter_subscribers`)).toEqual([]);
    const again = await sentRow('a@x.example');
    await poll(server({ inbox: [dsn('m2', again.msgId, 'a@x.example')] }));
    expect(await reasonOf('a@x.example')).toBe('complained');
  });

  it('a complaint naming someone else does nothing and is left where it is', async () => {
    const a = await sentRow('a@x.example');
    await sentRow('b@x.example');
    const s = server({ inbox: [arf('m1', a.msgId, 'b@x.example')] });
    expect(await poll(s)).toMatchObject({ complained: 0, left: 1, deleted: 0 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(s.inbox).toHaveLength(1);
  });

  it('a person’s reply in the inbox is never touched', async () => {
    await sentRow('a@x.example');
    const s = server({ inbox: [{ id: 'hi', to: ['news@news.testclub.example'], parts: [] }] });
    expect(await poll(s)).toMatchObject({ left: 1, deleted: 0 });
    expect(s.inbox).toHaveLength(1);
  });

  it('a report part only available as a blob is downloaded from the same server', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example', 'failed', '5.1.1', false)] });
    expect(await poll(s)).toMatchObject({ bounced: 1 });
    expect(s.calls.some((c) => c.url.startsWith(`${MAIL}/jmap/download/acc1/b-m1/`))).toBe(true);
  });
});

describe('Phase 3’s rules (PR C)', () => {
  const poll = (s: ReturnType<typeof server>) => bounces.pollBounces(db(), sender(s).mailbox!, key);
  const fp = async (email: string) => (await sup.fingerprint(email, key))!;

  it('our own queue expiry (failed, no Diagnostic-Code): marked failed, never suppressed or counted as bounced, and logged', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example', 'failed', '5.0.0', true, null)] });
    expect(await poll(s)).toMatchObject({ expired: 1, bounced: 0, deleted: 1 });
    expect(q(`SELECT status, error FROM email_sends`)).toEqual([{ status: 'failed', error: 'held_expired' }]);
    expect(q(`SELECT sent_count, bounced_count FROM email_campaigns WHERE id = ${r.cid}`)).toEqual([{ sent_count: 0, bounced_count: 0 }]);
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(q(`SELECT email FROM newsletter_subscribers`)).toEqual([{ email: 'a@x.example' }]);
    expect(err.mock.calls.map((c) => c.join(' ')).join(' ')).toContain('queue expired');
    err.mockRestore();
  });

  it('a news-queue expiry (5.0.0, no Diagnostic-Code, our Reporting-MTA) is soft: the address stays on the list for the next email (newsletters on sale, 2026-12-13)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await sentRow('a@x.example');
    // The same address in an earlier campaign: a hard bounce would delete every send row of the address; an expiry doesn't.
    const other = Number(sqlite.prepare(`INSERT INTO email_campaigns (subject, status, sent_count) VALUES ('Earlier', 'sent', 1) RETURNING id`).all()[0].id);
    sqlite.prepare(`INSERT INTO email_sends (campaign_id, email, leave_hash, status, sent_at) VALUES (?, 'a@x.example', 'hearlier', 'sent', '2027-01-01 00:30:00')`).run(other);
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example', 'failed', '5.0.0', true, null)] });
    expect(await poll(s)).toMatchObject({ expired: 1, bounced: 0, complained: 0 });
    // Not suppressed, still confirmed on the list (so the next campaign enqueues it), its other sends untouched.
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(q(`SELECT email, confirmed_at IS NOT NULL AS confirmed FROM newsletter_subscribers`)).toEqual([{ email: 'a@x.example', confirmed: 1 }]);
    expect(q(`SELECT campaign_id, status, error FROM email_sends ORDER BY campaign_id`)).toEqual([
      { campaign_id: r.cid, status: 'failed', error: 'held_expired' },
      { campaign_id: other, status: 'sent', error: null },
    ]);
    expect(q(`SELECT SUM(bounced_count) AS n FROM email_campaigns`)).toEqual([{ n: 0 }]);
    err.mockRestore();
  });

  it('suppressed ONLY on a remote 5xx Diagnostic-Code: a local or 4xx diagnostic on a failed notice is left alone', async () => {
    const r = await sentRow('a@x.example');
    const s = server({
      inbox: [
        dsn('m1', r.msgId, 'a@x.example', 'failed', '5.4.4', true, 'X-Postfix; host not found'),
        dsn('m2', r.msgId, 'a@x.example', 'failed', '5.0.0', true, 'smtp; 421 try later'),
        // A 5xx in a diagnostic that isn't the receiving server's SMTP reply.
        dsn('m3', r.msgId, 'a@x.example', 'failed', '5.0.0', true, 'X-Local; 550 queue policy'),
      ],
    });
    expect(await poll(s)).toMatchObject({ bounced: 0, expired: 0, left: 3 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(q(`SELECT status FROM email_sends`)).toEqual([{ status: 'sent' }]);
    // A remote 5xx with a 4.x status isn't a refusal either.
    const t = server({ inbox: [dsn('m4', r.msgId, 'a@x.example', 'failed', '4.2.2', true, 'smtp; 552 mailbox full')] });
    expect(await poll(t)).toMatchObject({ bounced: 0 });
  });

  it('a Message-ID whose tag verifies for another campaign than the row’s is never acted on', async () => {
    const r = await sentRow('a@x.example');
    const wrong = await bounces.sendMessageId(key, r.sid, r.cid + 7, 'news@news.testclub.example');
    const s = server({ inbox: [dsn('m1', wrong, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ bounced: 0, left: 1 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
  });

  it('a report without a Message-ID of ours is left, counted and logged, never acted on', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await sentRow('a@x.example');
    const bare: Inbox = { id: 'bare', to: ['news@news.testclub.example'], parts: [{ type: 'message/delivery-status', partId: 'p1', blobId: 'b-bare', text: 'Final-Recipient: rfc822; a@x.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 no\n' }] };
    const s = server({ inbox: [bare] });
    expect(await poll(s)).toMatchObject({ bounced: 0, left: 1, unverified: 1 });
    expect(q(`SELECT 1 FROM email_suppressed`)).toEqual([]);
    expect(log.mock.calls.map((c) => c.join(' ')).join(' ')).toContain('without a Message-ID of ours');
    log.mockRestore();
  });

  it('bounces in Junk are read too; a server without a Junk mailbox reads the Inbox only', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [{ ...dsn('m1', r.msgId, 'a@x.example'), box: 'junk' }] });
    expect(await poll(s)).toMatchObject({ bounced: 1 });
    expect((globalThis as { lastQuery?: { operator?: string; conditions?: { inMailbox: string }[] } }).lastQuery).toMatchObject({ operator: 'OR', conditions: [{ inMailbox: 'mb-in' }, { inMailbox: 'mb-junk' }] });
    const r2 = await sentRow('b@x.example');
    const t = server({ inbox: [dsn('m2', r2.msgId, 'b@x.example')], noJunk: true });
    expect(await poll(t)).toMatchObject({ bounced: 1 });
    expect((globalThis as { lastQuery?: unknown }).lastQuery).toEqual({ inMailbox: 'mb-in', notKeyword: 'publish_seen' });
  });

  it('a row past 90 days (only its fingerprint left) is matched by the fingerprint of the address the report names', async () => {
    const r = await sentRow('a@x.example');
    sqlite.prepare('UPDATE email_sends SET email = ? WHERE id = ?').run(`fp:${await fp('a@x.example')}`, r.sid);
    // Someone else named first (left: not this send's address), then the address itself (its fingerprint matches).
    const s = server({ inbox: [dsn('m2', r.msgId, 'someone@x.example'), dsn('m1', r.msgId, 'A@X.example')] });
    expect(await poll(s)).toMatchObject({ bounced: 1, left: 1 });
    expect(q(`SELECT 1 FROM email_sends`)).toEqual([]);
    expect(q(`SELECT 1 FROM newsletter_subscribers`)).toEqual([]);
  });

  it('a whole original message (message/rfc822) is read only to the end of its headers, whatever its size', async () => {
    const r = await sentRow('a@x.example');
    const m = dsn('m1', r.msgId, 'a@x.example');
    m.parts[1] = { type: 'message/rfc822', partId: 'p9', blobId: 'o-m1', text: `Message-ID: <${r.msgId}>\nSubject: News\n\n${'x'.repeat(500 * 1024)}`, size: 500 * 1024 };
    expect(await poll(server({ inbox: [m] }))).toMatchObject({ bounced: 1 });
    // Headers alone past the cap: not readable, so not verified, so left.
    const r2 = await sentRow('b@x.example');
    const n = dsn('m2', r2.msgId, 'b@x.example');
    n.parts[1] = { type: 'message/rfc822', partId: 'p9', blobId: 'o-m2', text: `X-Long: ${'y'.repeat(70 * 1024)}\nMessage-ID: <${r2.msgId}>\n\nbody` };
    expect(await poll(server({ inbox: [n] }))).toMatchObject({ bounced: 0, left: 1, unverified: 1 });
  });

  it('readHead stops at the first blank line and never reads past the cap', async () => {
    const { readHead, MAX_PART_BYTES } = await import('@/lib/jmap');
    expect(await readHead(new Response('A: 1\r\nB: 2\r\n\r\nbody'), MAX_PART_BYTES)).toBe('A: 1\r\nB: 2');
    expect(await readHead(new Response('A: 1\nB: 2'), MAX_PART_BYTES)).toBe('A: 1\nB: 2');
    let pulled = 0;
    const endless = new ReadableStream({
      pull(c) {
        pulled++;
        c.enqueue(new TextEncoder().encode('X: '.padEnd(8 * 1024, 'z') + '\n'));
      },
    });
    expect(await readHead(new Response(endless), MAX_PART_BYTES)).toBeNull();
    expect(pulled).toBeLessThanOrEqual(MAX_PART_BYTES / (8 * 1024) + 2);
  });
});

describe('Phase 3’s real bounce notices (__tests__/fixtures/p3-dsn, anonymised lab samples from our Stalwart 1.2.4)', () => {
  // The lab's server writes its own name, mail2.lab.example, as the Reporting-MTA: here it is "our" server.
  const poll = (s: ReturnType<typeof server>, ours = ['mail2.lab.example']) => bounces.pollBounces(db(), sender(s).mailbox!, key, bounces.MAX_BOUNCES_PER_RUN, Date.now(), ours);
  const FIX = path.join(process.cwd(), '__tests__', 'fixtures', 'p3-dsn');
  /**
   * One sample as the inbox would hold it: its message/delivery-status part and its message/rfc822 part (as the server
   * stores it: quoted-printable). The lab's Message-ID is swapped for one this site made (so its keyed tag verifies),
   * soft-wrapped mid-id the way Stalwart wraps a long line, and its recipient is read from the sample.
   */
  function sample(file: string, msgId: string): { inbox: Inbox; recipient: string } {
    const raw = readFileSync(path.join(FIX, file), 'utf8').replace(/\r\n/g, '\n');
    const boundary = /boundary="([^"]+)"/.exec(raw)![1];
    const parts = raw.split(`--${boundary}`).slice(1, -1);
    const body = (part: string) => part.slice(part.indexOf('\n\n') + 2);
    const ds = parts.find((x) => /Content-Type: message\/delivery-status/i.test(x))!;
    const orig = parts.find((x) => /Content-Type: message\/rfc822/i.test(x))!;
    const recipient = /Final-Recipient: rfc822;([^\s]+)/.exec(ds)![1];
    const half = Math.floor(msgId.length / 2);
    const wrapped = `Message-ID: <${msgId.slice(0, half)}=\n${msgId.slice(half)}>`;
    const origText = body(orig).replace(/^Message-ID: <send-[^>]+>/m, wrapped);
    expect(origText).toContain('=\n');
    const id = file.replace('.eml', '');
    return {
      recipient,
      inbox: {
        id,
        to: ['news@news.testclub.example'],
        parts: [
          { type: 'message/delivery-status', partId: 'p2', blobId: `b-${id}`, text: body(ds) },
          { type: 'message/rfc822', partId: 'p3', blobId: `o-${id}`, text: origText },
        ],
      },
    };
  }
  /** A sent row for the sample's own recipient, and the sample about it. */
  async function sentFor(file: string) {
    const probe = sample(file, 'send-1-000000000000.1@news.testclub.example');
    const r = await sentRow(probe.recipient);
    return { ...r, recipient: probe.recipient, inbox: sample(file, r.msgId).inbox };
  }

  it('a remote 5xx refusal (small and large newsletter): bounced and suppressed', async () => {
    for (const file of ['5xx-small-failed.eml', '5xx-large-failed.eml']) {
      const r = await sentFor(file);
      expect(await poll(server({ inbox: [r.inbox] })), file).toMatchObject({ bounced: 1, deleted: 1, unverified: 0 });
      expect(sqlite.prepare('SELECT reason FROM email_suppressed WHERE email_hash = ?').all(await sup.fingerprint(r.recipient, key)), file).toEqual([{ reason: 'bounced' }]);
    }
  });

  it('our own queue expiry (held by the cap, or the remote unreachable): marked failed, never suppressed', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Held by the cap (no Remote-MTA): held_expired, logged. The remote unreachable (a Remote-MTA, no code): our queue
    // gave up too, marked unreachable_expired. Neither suppressed.
    for (const [file, counts, error] of [
      ['expiry-held-failed.eml', { expired: 1, unreachable: 0 }, 'held_expired'],
      ['expiry-conn-failed.eml', { expired: 0, unreachable: 1 }, 'unreachable_expired'],
    ] as const) {
      const r = await sentFor(file);
      expect(await poll(server({ inbox: [r.inbox] })), file).toMatchObject({ ...counts, bounced: 0, deleted: 1 });
      expect(q(`SELECT status, error FROM email_sends WHERE id = ${r.sid}`), file).toEqual([{ status: 'failed', error }]);
    }
    expect(q('SELECT 1 FROM email_suppressed')).toEqual([]);
    // The same notices written by any other server than ours are never read as our expiry: left alone.
    sqlite.exec('DELETE FROM newsletter_subscribers; DELETE FROM email_sends');
    for (const file of ['expiry-held-failed.eml', 'expiry-conn-failed.eml']) {
      const r = await sentFor(file);
      expect(await poll(server({ inbox: [r.inbox] }), ['smtp.lefthanddev.com']), file).toMatchObject({ expired: 0, unreachable: 0, left: 1 });
      expect(q(`SELECT status FROM email_sends WHERE id = ${r.sid}`), file).toEqual([{ status: 'sent' }]);
    }
    err.mockRestore();
  });

  it('a delay notice (held or unreachable): only deleted', async () => {
    for (const file of ['expiry-held-delayed.eml', 'expiry-conn-delayed.eml']) {
      const r = await sentFor(file);
      expect(await poll(server({ inbox: [r.inbox] })), file).toMatchObject({ bounced: 0, expired: 0, deleted: 1 });
      expect(q(`SELECT status FROM email_sends WHERE id = ${r.sid}`), file).toEqual([{ status: 'sent' }]);
    }
    expect(q('SELECT 1 FROM email_suppressed')).toEqual([]);
  });

  it('the lab’s own Message-IDs (another site’s, unkeyed here) are never acted on', async () => {
    const raw = readFileSync(path.join(FIX, '5xx-small-failed.eml'), 'utf8');
    const recipient = /Final-Recipient: rfc822;([^\s]+)/.exec(raw)![1];
    await sentRow(recipient);
    const boundary = /boundary="([^"]+)"/.exec(raw)![1];
    const parts = raw.replace(/\r\n/g, '\n').split(`--${boundary}`).slice(1, -1).map((x) => x.slice(x.indexOf('\n\n') + 2));
    const inbox: Inbox = { id: 'lab', to: ['news@news.testclub.example'], parts: [{ type: 'message/delivery-status', partId: 'p2', blobId: 'b-lab', text: parts[1] }, { type: 'message/rfc822', partId: 'p3', blobId: 'o-lab', text: parts[2] }] };
    expect(await poll(server({ inbox: [inbox] }))).toMatchObject({ bounced: 0, left: 1, unverified: 1 });
  });

  it('a complaint shaped like RFC 5965’s example (SYNTHETIC: the lab has no feedback-loop source): complained', async () => {
    const r = await sentRow('somespammer@example.net');
    const report = [
      'Feedback-Type: abuse',
      'User-Agent: SomeGenerator/1.0',
      'Version: 1',
      'Original-Mail-From: <news@news.testclub.example>',
      'Original-Rcpt-To: <somespammer@example.net>',
      'Arrival-Date: Thu, 8 Mar 2005 14:00:00 EDT',
      'Reporting-MTA: dns; mail.example.com',
      'Source-IP: 192.0.2.1',
      'Authentication-Results: mail.example.com; spf=pass smtp.mail=news@news.testclub.example',
      '',
    ].join('\n');
    const orig = `From: <news@news.testclub.example>\nReceived: from mailserver.example.net (mailserver.example.net [192.0.2.1]) by example.com with ESMTP id M63d4137594e46; Thu, 08 Mar 2005 14:00:00 -0400\nTo: <somespammer@example.net>\nSubject: Earn money\nMIME-Version: 1.0\nContent-type: text/plain\nMessage-ID: <${r.msgId}>\nDate: Thu, 02 Sep 2004 12:31:03 -0500\n\nSpam Spam Spam\n`;
    const inbox: Inbox = {
      id: 'arf-rfc5965',
      to: ['news@news.testclub.example'],
      parts: [
        { type: 'message/feedback-report', partId: 'p2', blobId: 'b-arf', text: report },
        { type: 'message/rfc822', partId: 'p3', blobId: 'o-arf', text: orig },
      ],
    };
    expect(await poll(server({ inbox: [inbox] }))).toMatchObject({ complained: 1, deleted: 1 });
    expect(sqlite.prepare('SELECT reason FROM email_suppressed WHERE email_hash = ?').all(await sup.fingerprint('somespammer@example.net', key))).toEqual([{ reason: 'complained' }]);
  });

  it('quoted-printable: a soft-wrapped Message-ID reads back; an already decoded part reads too', () => {
    expect(bounces.qpDecode('a=3Db=\nc=C3=A9')).toBe('a=bcé');
    const id = 'send-7-abcdefabcdef.3@news.club.example';
    expect(bounces.readSendId(`From: x\nMessage-ID: <send-7-abcdef=\nabcdef.3@news.club.example>\n\n`)).toEqual({ id: 7, tag: 'abcdefabcdef', campaign: 3 });
    expect(bounces.readSendId(`DKIM-Signature: v=1; d=news.club.example\nMessage-ID: <${id}>\n\n`)).toEqual({ id: 7, tag: 'abcdefabcdef', campaign: 3 });
  });
});

describe('the review’s bounds (#68)', () => {
  const poll = (s: ReturnType<typeof server>) => bounces.pollBounces(db(), sender(s).mailbox!, key);

  it('HIGH: 25 report messages left alone never hold a real bounce back: it is handled on the next run', async () => {
    const r = await sentRow('a@x.example');
    const junk: Inbox[] = Array.from({ length: 25 }, (_, i) => dsn(`j${i}`, 'news@news.testclub.example', 'someone@x.example'));
    const s = server({ inbox: [...junk, dsn('real', r.msgId, 'a@x.example')] });
    const first = await poll(s);
    expect(first).toMatchObject({ read: 25, left: 25, bounced: 0 });
    // Judged and left: marked, not deleted.
    expect(s.inbox.filter((m) => m.keywords?.publish_seen)).toHaveLength(25);
    const second = await poll(s);
    expect(second).toMatchObject({ read: 1, bounced: 1, deleted: 1 });
    expect(s.inbox).toHaveLength(25);
  });

  it('review #83 LOW: messages with no report part (spam, replies) never take a report’s place: marked, nothing downloaded', async () => {
    const r = await sentRow('a@x.example');
    const spam: Inbox[] = Array.from({ length: 150 }, (_, i) => ({ id: `s${i}`, to: ['news@news.testclub.example'], parts: [] }));
    const s = server({ inbox: [...spam, dsn('real', r.msgId, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ read: 151, left: 150, bounced: 1, deleted: 1 });
    expect(s.inbox.filter((m) => m.keywords?.publish_seen)).toHaveLength(150);
    // Only the report message's parts were downloaded.
    expect(s.calls.filter((c) => c.url.includes('/jmap/download/')).map((c) => c.url.split('/')[6])).toEqual(['o-real', 'b-real']);
    // The query looks at MAX_SCAN messages, and the cost bound still holds (spam costs no download or database call).
    const query = s.calls.flatMap((c) => c.body?.methodCalls ?? []).find((m) => m[0] === 'Email/query')!;
    expect(query[1].limit).toBe(cs.MAX_SCAN);
  });

  it('MEDIUM: one message can’t eat the run: at most 2 report parts read, each charged; oversized parts never fetched', async () => {
    const r = await sentRow('a@x.example');
    const many: Inbox = { id: 'big', to: ['news@news.testclub.example'], parts: Array.from({ length: 1500 }, (_, i) => ({ type: 'message/delivery-status', partId: `p${i}`, blobId: `bb${i}`, text: 'Final-Recipient: rfc822; a@x.example\nAction: failed\nStatus: 5.1.1\n' })) };
    const huge = dsn('huge', r.msgId, 'a@x.example');
    huge.parts[0].size = 10_000_000;
    const s = server({ inbox: [many, huge] });
    const got = await sender(s).mailbox!.list(25);
    if ('error' in got) throw new Error('list failed');
    const downloads = s.calls.filter((c) => c.url.includes('/jmap/download/'));
    // big: its 2 report parts; huge: only the original's headers (its report part is too big to fetch).
    expect(downloads).toHaveLength(3);
    expect(got.calls).toBe(1 + 3);
    expect(got.messages.find((m) => m.id === 'big')!.parts).toHaveLength(2);
    expect(got.messages.find((m) => m.id === 'huge')!.parts).toEqual([
      { type: 'text/rfc822-headers', text: expect.stringContaining(`Message-ID: <${r.msgId}>`) },
      { type: 'message/delivery-status', text: null },
    ]);
    // Report parts are never asked for as bodyValues (they aren't text/*): fetchAllBodyValues is off.
    expect((globalThis as { lastGet?: { fetchAllBodyValues?: boolean; bodyProperties?: string[] } }).lastGet).toMatchObject({ fetchAllBodyValues: false, bodyProperties: expect.arrayContaining(['size']) });
    // And the next send still works.
    expect(await sender(s).send(msg())).toEqual({ ok: true });
  });

  it('a download is read only up to the cap, whatever its Content-Length says', async () => {
    const { readCapped, MAX_PART_BYTES } = await import('@/lib/jmap');
    expect(await readCapped(new Response('x'.repeat(10), { headers: { 'content-length': String(MAX_PART_BYTES + 1) } }), MAX_PART_BYTES)).toBeNull();
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(8 * 1024));
        c.close();
      },
    });
    expect(await readCapped(new Response(stream), MAX_PART_BYTES)).toBeNull();
    expect(await readCapped(new Response('Action: failed'), MAX_PART_BYTES)).toBe('Action: failed');
  });

  it('Message-ID tags use their own key, not the fingerprint key with a prefix, and cover the campaign too', async () => {
    const naive = async (text: string) => {
      const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
    };
    expect(await bounces.sendTag(key, 7, 3)).not.toBe(await naive('7.3'));
    expect(await bounces.sendTag(key, 7, 3)).toMatch(/^[0-9a-f]{12}$/);
    expect(await bounces.sendTag(key, 7, 3)).not.toBe(await bounces.sendTag(key, 7, 4));
    expect(await bounces.sendMessageId(key, 7, 3, 'news@News.Club.example')).toBe(`send-7-${await bounces.sendTag(key, 7, 3)}.3@news.club.example`);
    // Read back from the original message's headers only (never from its body).
    expect(bounces.readSendId(`From: x\r\nMessage-ID: <send-7-abcdefabcdef.3@news.club.example>\r\n\r\nbody`)).toEqual({ id: 7, tag: 'abcdefabcdef', campaign: 3 });
    expect(bounces.readSendId(`From: x\n\nMessage-ID: <send-7-abcdefabcdef.3@news.club.example>\n`)).toBeNull();
  });
});

describe('the second re-review (#68)', () => {
  const NOW = Date.parse('2027-01-02T02:00:00Z');
  const poll = (s: ReturnType<typeof server>, now = NOW) => bounces.pollBounces(db(), sender(s).mailbox!, key, bounces.MAX_BOUNCES_PER_RUN, now);

  it('MED: a real bounce whose report couldn’t be downloaded is not marked or lost: it is handled once the server answers', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example')], downloadStatus: 503 });
    expect(await poll(s)).toMatchObject({ deferred: 1, left: 0, bounced: 0, deleted: 0 });
    expect(s.inbox[0].keywords?.publish_seen).toBeFalsy();
    const ok = server({ inbox: s.inbox });
    expect(await poll(ok)).toMatchObject({ bounced: 1, deleted: 1 });
  });

  it('after one failed download, no more downloads this run (those messages wait too)', async () => {
    const a = await sentRow('a@x.example');
    const b = await sentRow('b@x.example');
    const s = server({ inbox: [dsn('m1', a.msgId, 'a@x.example'), dsn('m2', b.msgId, 'b@x.example')], downloadStatus: 503 });
    expect(await poll(s)).toMatchObject({ deferred: 2 });
    expect(s.calls.filter((c) => c.url.includes('/jmap/download/'))).toHaveLength(1);
  });

  it('a message whose report has failed to download for more than 48 hours is marked and left, so it can’t hold the queue', async () => {
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [{ ...dsn('m1', r.msgId, 'a@x.example'), receivedAt: '2026-12-30T00:00:00Z' }], downloadStatus: 503 });
    expect(await poll(s)).toMatchObject({ left: 1, deferred: 0 });
    expect(s.inbox[0].keywords?.publish_seen).toBe(true);
  });

  it('a report too big to read is judged as it is (left and marked), not retried for ever', async () => {
    const r = await sentRow('a@x.example');
    const big = dsn('m1', r.msgId, 'a@x.example');
    big.parts[0].size = 10_000_000;
    const s = server({ inbox: [big] });
    expect(await poll(s)).toMatchObject({ left: 1, deferred: 0 });
  });

  it('a report that says it is small but turns out too big is judged as it is (left and marked), not retried', async () => {
    const r = await sentRow('a@x.example');
    const liar = dsn('m1', r.msgId, 'a@x.example');
    liar.parts[0].size = 100;
    liar.parts[0].text = 'x'.repeat(70 * 1024);
    const s = server({ inbox: [liar] });
    expect(await poll(s)).toMatchObject({ left: 1, deferred: 0 });
    expect(s.inbox[0].keywords?.publish_seen).toBe(true);
  });

  it('a forwarded or aliased address: the Original-Recipient on file matches', async () => {
    const r = await sentRow('old@x.example');
    const alias: Inbox = {
      id: 'al',
      to: ['news@news.testclub.example'],
      parts: [
        { type: 'message/delivery-status', partId: 'p1', blobId: 'b-al', text: 'Reporting-MTA: dns; mx\n\nOriginal-Recipient: rfc822; old@x.example\nFinal-Recipient: rfc822; new@y.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 gone\n' },
        original('al', r.msgId),
      ],
    };
    expect(await poll(server({ inbox: [alias] }))).toMatchObject({ bounced: 1 });
    // The address on file is the one suppressed, never the Final-Recipient the report names.
    expect(q(`SELECT reason FROM email_suppressed WHERE email_hash = '${await sup.fingerprint('old@x.example', key)}'`)).toEqual([{ reason: 'bounced' }]);
    expect(q(`SELECT 1 FROM email_suppressed WHERE email_hash = '${await sup.fingerprint('new@y.example', key)}'`)).toEqual([]);
    expect(bounces.parseDsn('Final-Recipient: rfc822;<A@B.example>\nAction: Failed\nStatus: 5.1.1 (user unknown)\nRemote-MTA: dns; mx.b.example\n')).toEqual([{ recipients: ['a@b.example'], action: 'failed', status: '5.1.1 (user unknown)', diagnostic: '', remote5xx: false, remoteMta: 'dns; mx.b.example' }]);
  });

  it('a mark the server refuses is counted and logged, never silent', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = server({ inbox: [{ id: 'hi', to: ['news@news.testclub.example'], parts: [] }], markOk: false });
    expect(await poll(s)).toMatchObject({ left: 1, markFailed: 1 });
    expect(err).toHaveBeenCalledWith('[campaigns] the mail server did not take the judged mark on', 1, 'inbox messages');
    err.mockRestore();
  });

  it('one message failing (a database error) never stops the others; it waits for next hour', async () => {
    const a = await sentRow('a@x.example');
    const b = await sentRow('b@x.example');
    const real = db();
    let n = 0;
    const flaky = new Proxy(real, { get: (t, p) => (p === 'batch' ? async (st: never) => (++n === 1 ? Promise.reject(new Error('d1 down')) : t.batch(st)) : Reflect.get(t, p)) });
    const s = server({ inbox: [dsn('m1', a.msgId, 'a@x.example'), dsn('m2', b.msgId, 'b@x.example')] });
    const r = await bounces.pollBounces(flaky as D1Database, sender(s).mailbox!, key, 25, NOW);
    expect(r).toMatchObject({ deferred: 1, bounced: 1, deleted: 1 });
    expect(s.inbox.map((m) => m.id)).toEqual(['m1']);
  });

  it('the poll’s cost never passes the bound the run charges up front', async () => {
    const msgs: Inbox[] = [];
    for (let i = 0; i < 25; i++) {
      const r = await sentRow(`p${i}@x.example`);
      const m = dsn(`m${i}`, r.msgId, `p${i}@x.example`);
      m.parts.push({ ...m.parts[0], partId: 'p2', blobId: `b2-m${i}` });
      msgs.push(m);
    }
    const r = await poll(server({ inbox: msgs }));
    expect(r.bounced).toBe(25);
    expect(r.calls).toBeLessThanOrEqual(bounces.POLL_OPS_BOUND);
  });

  it('a crafted report of thousands of blocks parses without throwing', () => {
    expect(() => bounces.parseArf('a\n\n'.repeat(21845))).not.toThrow();
    expect(() => bounces.parseDsn('a: b\n'.repeat(13000))).not.toThrow();
  });

  it('the download template is compared after normalising (default port, letter case), and a user@host trick is refused', async () => {
    const { JmapClient } = await import('@/lib/jmap');
    const ses = async (downloadUrl: string) =>
      new JmapClient({ url: 'https://mail.x.example', user: 'u', token: TOKEN }, (async () => Response.json({ apiUrl: 'https://mail.x.example/api', downloadUrl, primaryAccounts: { 'urn:ietf:params:jmap:mail': 'a' } })) as unknown as typeof fetch).getSession();
    expect(await ses('https://mail.x.example:443/dl/{blobId}')).toMatchObject({ accountId: 'a' });
    expect(await ses('https://MAIL.x.example/dl/{blobId}')).toMatchObject({ accountId: 'a' });
    expect(await ses('https://mail.x.example@evil.example/{blobId}')).toMatchObject({ error: 'session_off_origin' });
    expect(await ses('https://mail.x.example:8443/dl/{blobId}')).toMatchObject({ error: 'session_off_origin' });
  });
});

describe('the security review (#83)', () => {
  const poll = (s: ReturnType<typeof server>) => bounces.pollBounces(db(), sender(s).mailbox!, key);
  const fp = async (email: string) => (await sup.fingerprint(email, key))!;
  const reasonOf = async (email: string) => (sqlite.prepare('SELECT reason FROM email_suppressed WHERE email_hash = ?').all(await fp(email))[0] as { reason?: string } | undefined)?.reason ?? null;
  const report = (id: string, msgId: string, ds: string): Inbox => ({
    id,
    to: ['news@news.testclub.example'],
    parts: [{ type: 'message/delivery-status', partId: 'p1', blobId: `b-${id}`, text: ds }, original(id, msgId)],
  });

  it('HIGH: a subscriber’s own tag with someone else’s Final-Recipient never suppresses them (the reviewer’s exact report)', async () => {
    const victim = await sentRow('victim@x.example');
    const att = await sentRow('attacker@evil.example');
    const forged = (v: string) => `Reporting-MTA: dns; whatever\n\nFinal-Recipient: rfc822; ${v}\nOriginal-Recipient: rfc822; attacker@evil.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 no\n`;
    const s = server({ inbox: ['v1@x.example', 'victim@x.example', 'notasub@y.example'].map((v, i) => report(`f${i}`, att.msgId, forged(v))) });
    const r = await poll(s);
    // The tag acts once, on its own row's address: the attacker suppresses only themselves.
    expect(r).toMatchObject({ bounced: 1 });
    for (const e of ['victim@x.example', 'v1@x.example', 'notasub@y.example']) expect(await reasonOf(e), e).toBeNull();
    expect(await reasonOf('attacker@evil.example')).toBe('bounced');
    expect(q(`SELECT email FROM newsletter_subscribers`)).toEqual([{ email: 'victim@x.example' }]);
    expect(q(`SELECT id, status FROM email_sends`)).toEqual([{ id: victim.sid, status: 'sent' }]);
    expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${victim.cid}`)).toEqual([{ bounced_count: 0 }]);
  });

  it('HIGH: a row past 90 days (fingerprint only): the named address that matches it is the one suppressed, never another', async () => {
    const att = await sentRow('attacker@evil.example');
    sqlite.prepare(`UPDATE email_sends SET email = ? WHERE id = ?`).run(`fp:${await fp('attacker@evil.example')}`, att.sid);
    await sentRow('victim@x.example');
    const s = server({ inbox: [report('f', att.msgId, `Reporting-MTA: dns; x\n\nFinal-Recipient: rfc822; victim@x.example\nOriginal-Recipient: rfc822; attacker@evil.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 no\n`)] });
    expect(await poll(s)).toMatchObject({ bounced: 1 });
    expect(await reasonOf('victim@x.example')).toBeNull();
    expect(await reasonOf('attacker@evil.example')).toBe('bounced');
    expect(q(`SELECT email FROM newsletter_subscribers`)).toEqual([{ email: 'victim@x.example' }]);
  });

  it('HIGH: a tag acts at most once, and only on a send that may have gone out', async () => {
    // Never went, already handled, or our own queue gave up on it: never acted on.
    for (const [status, error] of [['bounced', null], ['queued', null], ['skipped', null], ['failed', 'held_expired'], ['failed', 'unreachable_expired']] as const) {
      const who = `${status}-${error ?? 'x'}@x.example`;
      const r = await sentRow(who);
      sqlite.prepare(`UPDATE email_sends SET status = ?, error = ? WHERE id = ?`).run(status, error, r.sid);
      const s = server({ inbox: [dsn(`m-${who}`, r.msgId, who), arf(`a-${who}`, r.msgId, who)] });
      expect(await poll(s), who).toMatchObject({ bounced: 0, complained: 0, expired: 0, deleted: 2 });
      expect(await reasonOf(who), who).toBeNull();
      expect(q(`SELECT status FROM email_sends WHERE id = ${r.sid}`), who).toEqual([{ status }]);
    }
    // Review #83 MED: a row that may have gone out ('sending' after a crash, failed on an uncertain 502 during the
    // restart, failed with no error) is acted on: the row's own address suppressed, the count left alone (not 'sent').
    for (const [status, error] of [['sending', null], ['failed', 'http_502'], ['failed', null]] as const) {
      const who = `${status}-${error ?? 'x'}@x.example`;
      const r = await sentRow(who);
      sqlite.prepare(`UPDATE email_sends SET status = ?, error = ? WHERE id = ?`).run(status, error, r.sid);
      expect(await poll(server({ inbox: [dsn(`m-${who}`, r.msgId, who), dsn(`n-${who}`, r.msgId, who)] })), who).toMatchObject({ bounced: 1, deleted: 2 });
      expect(await reasonOf(who), who).toBe('bounced');
      expect(q(`SELECT 1 FROM newsletter_subscribers WHERE email = '${who}'`), who).toEqual([]);
      expect(q(`SELECT 1 FROM email_sends WHERE id = ${r.sid}`), who).toEqual([]);
      expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${r.cid}`), who).toEqual([{ bounced_count: 0 }]);
    }
    // A row stored in another letter case (an automatic email's address) is still acted on once: its row goes by id.
    const mixed = await sentRow('Mixed@X.example');
    expect(await poll(server({ inbox: [dsn('mx1', mixed.msgId, 'mixed@x.example'), dsn('mx2', mixed.msgId, 'mixed@x.example')] }))).toMatchObject({ bounced: 1, deleted: 2 });
    expect(q(`SELECT 1 FROM email_sends WHERE id = ${mixed.sid}`)).toEqual([]);
    expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${mixed.cid}`)).toEqual([{ bounced_count: 1 }]);
    // A complaint about a 'sending' row: complained.
    const c = await sentRow('c-sending@x.example');
    sqlite.prepare(`UPDATE email_sends SET status = 'sending' WHERE id = ?`).run(c.sid);
    expect(await poll(server({ inbox: [arf('c1', c.msgId, 'c-sending@x.example')] }))).toMatchObject({ complained: 1 });
    expect(await reasonOf('c-sending@x.example')).toBe('complained');
    // Our expiry about a 'sending' row: marked failed; about a row already failed: nothing to mark, only deleted.
    const sx = await sentRow('sx@x.example');
    sqlite.prepare(`UPDATE email_sends SET status = 'sending' WHERE id = ?`).run(sx.sid);
    expect(await poll(server({ inbox: [dsn('sx', sx.msgId, 'sx@x.example', 'failed', '5.0.0', true, null)] }))).toMatchObject({ expired: 1 });
    expect(q(`SELECT status, error FROM email_sends WHERE id = ${sx.sid}`)).toEqual([{ status: 'failed', error: 'held_expired' }]);
    const fx = await sentRow('fx@x.example');
    sqlite.prepare(`UPDATE email_sends SET status = 'failed', error = 'http_502' WHERE id = ?`).run(fx.sid);
    expect(await poll(server({ inbox: [dsn('fx', fx.msgId, 'fx@x.example', 'failed', '5.0.0', true, null)] }))).toMatchObject({ expired: 0, deleted: 1 });
    expect(q(`SELECT status, error FROM email_sends WHERE id = ${fx.sid}`)).toEqual([{ status: 'failed', error: 'http_502' }]);
    // The same real bounce three times: once.
    const r = await sentRow('a@x.example');
    const s = server({ inbox: [dsn('m1', r.msgId, 'a@x.example'), dsn('m2', r.msgId, 'a@x.example'), arf('m3', r.msgId, 'a@x.example')] });
    expect(await poll(s)).toMatchObject({ bounced: 1, complained: 0, deleted: 3 });
    expect(q(`SELECT bounced_count FROM email_campaigns WHERE id = ${r.cid}`)).toEqual([{ bounced_count: 1 }]);
  });

  it('MED: a failure with no code is our expiry only in a report our own server wrote; a remote 5xx in any block wins', async () => {
    // A remote server's own report (its Reporting-MTA), 5.2.2 with no Diagnostic-Code: left alone.
    const a = await sentRow('a@x.example');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await poll(server({ inbox: [report('e1', a.msgId, `Reporting-MTA: dns; mx.gmail.example\n\nFinal-Recipient: rfc822; a@x.example\nAction: failed\nStatus: 5.2.2\n`)] }))).toMatchObject({ expired: 0, unreachable: 0, bounced: 0, left: 1 });
    // Review #83: logged with the server that wrote it, so a rename of our own shows up (only safe characters kept).
    expect(log).toHaveBeenCalledWith('[campaigns] a failure with no code from another Reporting-MTA left alone:', 'mx.gmail.example');
    log.mockClear();
    const a2 = await sentRow('a2@x.example');
    await poll(server({ inbox: [report('e1b', a2.msgId, `Reporting-MTA: dns; evil\u0007<x>\n\nFinal-Recipient: rfc822; a2@x.example\nAction: failed\nStatus: 5.0.0\n`)] }));
    expect(log).toHaveBeenCalledWith('[campaigns] a failure with no code from another Reporting-MTA left alone:', 'evil??x?');
    log.mockRestore();
    expect(q(`SELECT status FROM email_sends WHERE id = ${a.sid}`)).toEqual([{ status: 'sent' }]);
    // A 4.4.7 with no code first, then a remote 550 for the same address: bounced, whoever wrote it.
    const b = await sentRow('b@x.example');
    expect(await poll(server({ inbox: [report('e2', b.msgId, `Reporting-MTA: dns; smtp.lefthanddev.com\n\nFinal-Recipient: rfc822; b@x.example\nAction: failed\nStatus: 4.4.7\n\nFinal-Recipient: rfc822; b@x.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 x\n`)] }))).toMatchObject({ bounced: 1, expired: 0 });
    // Ours, no code, no Remote-MTA: held until it expired. Ours with a Remote-MTA: the remote never answered.
    const c = await sentRow('c@x.example');
    expect(await poll(server({ inbox: [report('e3', c.msgId, `Reporting-MTA: dns; SMTP.lefthanddev.com.\n\nFinal-Recipient: rfc822; c@x.example\nAction: failed\nStatus: 5.0.0\n`)] }))).toMatchObject({ expired: 1 });
    expect(q(`SELECT status, error FROM email_sends WHERE id = ${c.sid}`)).toEqual([{ status: 'failed', error: 'held_expired' }]);
    const d = await sentRow('d@x.example');
    expect(await poll(server({ inbox: [report('e4', d.msgId, `Reporting-MTA: dns; smtp.lefthanddev.com\n\nFinal-Recipient: rfc822; d@x.example\nAction: failed\nStatus: 5.0.0\nRemote-MTA: dns; 192.0.2.8\n`)] }))).toMatchObject({ expired: 0, unreachable: 1 });
    expect(q(`SELECT status, error FROM email_sends WHERE id = ${d.sid}`)).toEqual([{ status: 'failed', error: 'unreachable_expired' }]);
    // Reporting-MTA only counts from the per-message block, not a per-recipient one.
    const e = await sentRow('e@x.example');
    expect(await poll(server({ inbox: [report('e5', e.msgId, `Arrival-Date: x\n\nFinal-Recipient: rfc822; e@x.example\nReporting-MTA: dns; smtp.lefthanddev.com\nAction: failed\nStatus: 5.0.0\n`)] }))).toMatchObject({ expired: 0, left: 1 });
    expect(bounces.reportingMta('Reporting-MTA: dns; Mail.Example.\n\nFinal-Recipient: rfc822; a@b')).toBe('mail.example');
    expect(bounces.OUR_REPORTING_MTA).toEqual(['smtp.lefthanddev.com']);
  });

  it('LOW: a folded Message-ID header is read', async () => {
    const r = await sentRow('a@x.example');
    expect(bounces.readSendId(`From: x\nMessage-ID:\n <${r.msgId}>\nSubject: y\n\n`)).toMatchObject({ id: r.sid, campaign: r.cid });
    expect(bounces.readSendId(`From: x\r\nMessage-ID:\r\n\t<${r.msgId}>\r\n\r\n`)).toMatchObject({ id: r.sid });
    // A folded line in the body (after the blank line) still never counts.
    expect(bounces.readSendId(`From: x\n\nMessage-ID:\n <${r.msgId}>\n`)).toBeNull();
    const s = server({ inbox: [{ id: 'f', to: ['news@news.testclub.example'], parts: [dsn('f', r.msgId, 'a@x.example').parts[0], { type: 'text/rfc822-headers', partId: 'p9', blobId: 'o-f', text: `From: x\nMessage-ID:\n <${r.msgId}>\n\n` }] }] });
    expect(await poll(s)).toMatchObject({ bounced: 1 });
  });
});

describe('in the hourly run', () => {
  beforeEach(async () => {
    await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926', supportEmail: 'hello@testclub.example' });
    await sd.loadSiteDetails(db(), true);
  });
  const env = { DB: undefined as unknown as D1Database, AUTH_SECRET: SECRET, ...ENV };
  const flagsOk = async (now: Date) => ({ addons: ['newsletters' as const], boardReportOff: false, ...openShare(now), mailReady: FROM_DOMAIN });

  it('Phase 3: nothing is claimed, polled or sent from 00:35 to 00:55 UTC (the mail server’s nightly restart)', async () => {
    sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run('ok@x.example', '2027-01-01 00:00:00');
    sqlite.exec(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at) VALUES ('Spring', '', '[{"type":"heading","text":"Hi"}]', 'scheduled', '2027-01-02 00:00:00')`);
    for (const t of ['00:35:00', '00:40:30', '00:54:59']) {
      const s = server();
      const r = await run.runCampaigns({ ...env, DB: db() }, { now: new Date(`2027-01-02T${t}Z`), sender: cs.campaignSender(ENV, ORIGIN, 'Test Club', s.fetcher), flags: flagsOk });
      expect(r).toEqual({ ran: false, locks: [], wait: 'restart' });
      expect(s.calls).toEqual([]);
      expect(q(`SELECT hour FROM email_send_hours`)).toEqual([]);
    }
    // Just after it: the hour's full run, which sends.
    const s = server();
    const r = await run.runCampaigns({ ...env, DB: db() }, { now: new Date('2027-01-02T00:55:00Z'), sender: cs.campaignSender(ENV, ORIGIN, 'Test Club', s.fetcher), flags: flagsOk });
    expect(r).toMatchObject({ ran: true, full: true, sent: 1 });
    // And just before it, on another day.
    expect(run.MAIL_RESTART_UTC).toEqual({ from: 35, to: 55 });
    const before = await run.runCampaigns({ ...env, DB: db() }, { now: new Date('2027-01-03T00:34:59Z'), sender: cs.campaignSender(ENV, ORIGIN, 'Test Club', server().fetcher), flags: flagsOk });
    expect(before).toMatchObject({ ran: true, full: true });
  });

  it('bounces are read before sending: a bounced address gets nothing this hour; sends carry a verifying Message-ID', async () => {
    const old = await sentRow('gone@x.example');
    sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run('ok@x.example', '2027-01-01 00:00:00');
    sqlite.exec(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at) VALUES ('Spring', '', '[{"type":"heading","text":"Hi"}]', 'scheduled', '2027-01-02 00:00:00')`);
    const s = server({ inbox: [dsn('m1', old.msgId, 'gone@x.example')] });
    const r = await run.runCampaigns({ ...env, DB: db() }, { now: new Date('2027-01-02T00:30:00Z'), sender: cs.campaignSender(ENV, ORIGIN, 'Test Club', s.fetcher), flags: flagsOk });
    expect(r).toMatchObject({ ran: true, bounced: 1, sent: 1 });
    const submits = s.calls.flatMap((c) => c.body?.methodCalls ?? []).filter((m) => m[0] === 'EmailSubmission/set');
    expect(submits).toHaveLength(1);
    const env1 = (submits[0][1].create as { s: { envelope: { mailFrom: { email: string }; rcptTo: { email: string }[] } } }).s.envelope;
    expect(env1.rcptTo).toEqual([{ email: 'ok@x.example' }]);
    // The account's own envelope (Phase 3: Stalwart holds it to the account), and a Message-ID that names the send.
    expect(env1.mailFrom).toEqual({ email: 'news@news.testclub.example' });
    const made = s.calls.flatMap((c) => c.body?.methodCalls ?? []).find((m) => m[0] === 'Email/set' && m[1].create)!;
    const mid = (made[1].create as { m: { messageId: string[] } }).m.messageId[0];
    const v = bounces.readSendId(`Message-ID: <${mid}>\n\n`)!;
    expect(v.tag).toBe(await bounces.sendTag(key, v.id, v.campaign));
    const row = q<{ id: number; campaign_id: number }>(`SELECT id, campaign_id FROM email_sends WHERE email = 'ok@x.example'`)[0];
    expect([v.id, v.campaign]).toEqual([row.id, row.campaign_id]);
    // Replies go to the site's support address, never the polled mailbox.
    const created = s.calls.flatMap((c) => c.body?.methodCalls ?? []).find((m) => m[0] === 'Email/set' && m[1].create)!;
    expect((created[1].create as { m: { replyTo: unknown } }).m.replyTo).toEqual([{ email: 'hello@testclub.example' }]);
  });

  it('Phase 3: a send the server turned away at RCPT (final, 452) goes back in the queue, never counted as sent', async () => {
    sqlite.prepare('INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, ?)').run('ok@x.example', '2027-01-01 00:00:00');
    sqlite.exec(`INSERT INTO email_campaigns (subject, preheader, blocks_json, status, send_at) VALUES ('Spring', '', '[{"type":"heading","text":"Hi"}]', 'scheduled', '2027-01-02 00:00:00')`);
    const s = server({ undo: 'final', createStatus: { 'ok@x.example': { delivered: 'no', smtpReply: '452 4.4.5 Rate limit exceeded, try again later.' } } });
    const r = await run.runCampaigns({ ...env, DB: db() }, { now: new Date('2027-01-02T00:30:00Z'), sender: cs.campaignSender(ENV, ORIGIN, 'Test Club', s.fetcher), flags: flagsOk });
    expect(r).toMatchObject({ ran: true, sent: 0, requeued: 1 });
    expect(q(`SELECT status FROM email_sends WHERE email = 'ok@x.example'`)).toEqual([{ status: 'queued' }]);
    expect(q(`SELECT sent_count FROM email_campaigns`)).toEqual([{ sent_count: 0 }]);
  });

  it('the run builds its own sender from the Worker’s config, and none without it', async () => {
    const r = await run.runCampaigns({ DB: db(), AUTH_SECRET: SECRET, NEXT_PUBLIC_SITE_URL: ORIGIN }, { now: new Date('2027-01-02T00:30:00Z'), flags: flagsOk });
    expect(r).toMatchObject({ ran: false, locks: expect.arrayContaining([expect.objectContaining({ id: 'sender' })]) });
    // With the config, the same run builds the sender itself (only the server is missing here, so it can't reach it).
    const reached: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      reached.push(String(u));
      throw new TypeError('no network in tests');
    });
    try {
      const withConfig = await run.runCampaigns({ DB: db(), AUTH_SECRET: SECRET, ...ENV }, { now: new Date('2027-01-02T00:30:00Z'), flags: flagsOk });
      expect(withConfig.ran).toBe(true);
      // Its only request was to the configured server (the bounce poll), which "couldn't be reached".
      expect(reached).toEqual([`${MAIL}/.well-known/jmap`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
