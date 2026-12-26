// Email campaigns: the one way a campaign email leaves the site (spec "Sending"). It never uses the EMAIL binding
// (Cloudflare Email Sending, transactional only): campaigns go through our shared mail server's newsletter-only address
// (owner, 2026-12-12: the "Email newsletters" add-on), as this site's own sending account there, over JMAP (lib/jmap.ts).
// Tests replace campaignSender() with a fake.
//
// CONFIG (per site Worker, nothing in D1): the secret MAIL_SEND_TOKEN (the sending account's app password), and the vars
// MAIL_JMAP_URL (https origin of the shared mail server), MAIL_FROM (the sending account's address, e.g. news@client.example),
// optional MAIL_FROM_NAME and MAIL_SEND_USER (the login, default MAIL_FROM). Missing any: no sender, and sending stays
// locked with "Sending isn't set up yet". THE FROM RULE: the From address must be on news.<the site's own domain, or a
// parent of it> (its public address's host, without a leading www.; Phase 3: the sending account is news@news.<client>,
// and Stalwart holds From = envelope = that address); a site with no domain of its own can't send campaigns, on purpose.
// The run also needs the board's records-green answer for exactly that domain (lib/site-mail.ts sendingRecordsGreen:
// our MX, SPF and the DKIM keys on the news subdomain, DMARC on the main domain), so the From is always signed for it.
//
// THE CONTRACT: every message goes through guarded() before any sender sees it, so no header can be injected whatever
// the sender is: a CR, LF or any other control or invisible character in the recipient, the From address or name, the
// subject, the envelope sender, the Reply-To or any extra header refuses the message (headerProblem). Every address
// must be one plain address. The server encodes the body (JMAP bodyValues): the HTML's long lines are its job.
import { isSharedSuffix } from './shared-suffixes';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NOT_ONE_LINE } from './campaign-blocks';
import { JmapClient, MAX_PART_BYTES, responseFor, type JmapError } from './jmap';

export interface CampaignMessage {
  to: string;
  from: { email: string; name: string };
  /** One line, checked (lib/campaign-blocks.ts): it becomes a mail header. */
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  /**
   * The Message-ID (without angle brackets) for a campaign send: send-<id>-<keyed tag>.<campaign>@<From domain>
   * (lib/campaign-bounces.ts sendMessageId), so its bounce, which carries the original message, finds its row. Phase 3:
   * Stalwart holds the envelope to the account's own address, so per-message envelopes (VERP) are impossible. A test send
   * has none (the server makes one).
   */
  messageId?: string;
  /** Where a reader's reply goes (the site's support address), so replies don't land in the polled mailbox. */
  replyTo?: string;
}

/**
 * `retryable`: the server definitely did NOT take the message (unreachable, refused before accepting it), so the send can
 * go back in the queue for the next hour. Anything uncertain (a timeout after sending) is not retryable: nobody gets an
 * email twice.
 */
export type SendOutcome = { ok: true } | { ok: false; error: string; retryable?: boolean };

/**
 * A message in the sending account's inbox: who it was addressed to, when it arrived, and its report parts' text. A part
 * with `transient` couldn't be read this time (a failed download): the message is read again next hour, never marked.
 */
export interface InboxMessage {
  id: string;
  to: string[];
  /** ISO time it arrived ('' if the server didn't say). */
  receivedAt: string;
  parts: { type: string; text: string | null; transient?: boolean }[];
}

/**
 * The sending account's inbox, where bounces and complaints arrive (lib/campaign-bounces.ts). list() returns only messages
 * not yet judged (no SEEN_KEYWORD) and how many server calls reading them took (charged to the run's budget).
 */
export interface CampaignMailbox {
  /**
   * Up to `limit` messages with a report part (a DSN or ARF report), plus every message without one among the first
   * MAX_SCAN not judged yet: those come with no parts (nothing downloaded) and are only marked judged, so a pile of spam
   * or replies never takes the report messages' places (review #83).
   */
  list(limit: number): Promise<{ messages: InboxMessage[]; calls: number } | JmapError>;
  destroy(ids: string[]): Promise<boolean>;
  /** Marks messages judged and left alone, so they never block the queue again. */
  markSeen(ids: string[]): Promise<boolean>;
}

/** The keyword on an inbox message publiSH has judged and left (a person's reply, an unverifiable report). */
export const SEEN_KEYWORD = 'publish_seen';
/** How many messages not judged yet one poll looks at (their structure only, one request). */
export const MAX_SCAN = 200;
/** At most this many report parts are read from one message (each may cost a download). */
export const MAX_REPORT_PARTS = 2;
/** The original message's part types, of which one (its headers only) is read per message. */
const ORIGINAL_TYPES = ['text/rfc822-headers', 'message/rfc822'];

export interface CampaignSender {
  send(message: CampaignMessage): Promise<SendOutcome>;
  /** The From every message must carry (the sending account). */
  from?: { email: string; name: string };
  mailbox?: CampaignMailbox;
}

const PLAIN_ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,76}$/;
/** A Message-ID without its angle brackets: a dot-atom, an @, and a domain. */
const MESSAGE_ID = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,128}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** Why a message can't be handed to a sender, or null when every header value is one clean line. */
export function headerProblem(m: CampaignMessage): string | null {
  const values: [string, string][] = [
    ['to', m.to],
    ['from', m.from.email],
    ['from name', m.from.name],
    ['subject', m.subject],
    ...(m.messageId !== undefined ? [['message-id', m.messageId] as [string, string]] : []),
    ...(m.replyTo !== undefined ? [['reply-to', m.replyTo] as [string, string]] : []),
    ...Object.entries(m.headers).map(([k, v]) => [`header ${k}`, v] as [string, string]),
  ];
  for (const [what, v] of values) if (typeof v !== 'string' || NOT_ONE_LINE.test(v)) return `bad ${what}`;
  for (const k of Object.keys(m.headers)) if (!HEADER_NAME.test(k)) return 'bad header name';
  if (!PLAIN_ADDRESS.test(m.to) || m.to.length > 254) return 'bad to';
  if (!PLAIN_ADDRESS.test(m.from.email)) return 'bad from';
  if (m.messageId !== undefined && !MESSAGE_ID.test(m.messageId)) return 'bad message-id';
  if (m.replyTo !== undefined && !PLAIN_ADDRESS.test(m.replyTo)) return 'bad reply-to';
  return null;
}

/** One plain address (the same rule guarded() applies). */
export const isPlainAddress = (s: unknown): s is string => typeof s === 'string' && s.length <= 254 && PLAIN_ADDRESS.test(s);

/** The sender behind the contract: a message with a bad header value is refused and never reaches `inner`. */
export function guarded(inner: CampaignSender): CampaignSender {
  return {
    send: async (m) => {
      const problem = headerProblem(m);
      return problem ? { ok: false, error: problem } : inner.send(m);
    },
    from: inner.from,
    mailbox: inner.mailbox,
  };
}

export interface SenderConfig {
  url: string;
  user: string;
  token: string;
  from: { email: string; name: string };
}

type Env = Record<string, unknown>;

/** The Worker's env: passed in (the scheduled run), else the request's (the app), else process.env (tests). */
function envOf(env?: Env): Env {
  if (env) return env;
  try {
    return { ...(process.env as Env), ...(getCloudflareContext().env as unknown as Env) };
  } catch {
    return process.env as Env;
  }
}

/** The sender's settings from the Worker's vars and secret, or null when any is missing or malformed. */
export function senderConfig(env?: Env, siteName = ''): SenderConfig | null {
  const e = envOf(env);
  const str = (k: string) => (typeof e[k] === 'string' ? (e[k] as string).trim() : '');
  const token = str('MAIL_SEND_TOKEN');
  const from = str('MAIL_FROM').toLowerCase();
  let url = '';
  try {
    const u = new URL(str('MAIL_JMAP_URL'));
    url = u.protocol === 'https:' && !u.username && !u.password ? u.origin : '';
  } catch {
    url = '';
  }
  if (token.length < 16 || !url || !isPlainAddress(from)) return null;
  const user = str('MAIL_SEND_USER') || from;
  const name = str('MAIL_FROM_NAME') || siteName;
  if (NOT_ONE_LINE.test(user) || NOT_ONE_LINE.test(name)) return null;
  return { url, user, token, from: { email: from, name } };
}

/** Our own mail server's host: the privacy policy names it only when the sender is it (MAIL_JMAP_URL). */
export const OUR_MAIL_HOST = 'smtp.lefthanddev.com';

/** Whether this site's configured sender is our own mail server. */
export function sendsViaOurServer(env?: Env): boolean {
  const cfg = senderConfig(env);
  if (!cfg) return false;
  try {
    return new URL(cfg.url).hostname === OUR_MAIL_HOST;
  } catch {
    return false;
  }
}

/** Cheap: is a sender configured at all (the hourly trigger's first check, before anything else runs). */
export const senderConfigured = (env?: Env) => !!senderConfig(env);

/** Shared platform domains: never a client's own, so never a campaign's From. */
const PLATFORM_DOMAINS = ['lefthanddev.com', 'workers.dev'];

/**
 * The From rule: its domain is the site's own (its public https address's host, a leading www. dropped), and never a
 * shared platform domain (a site still on <site>.lefthanddev.com has no domain of its own).
 */
export function fromAllowed(fromEmail: string, origin: string | null): boolean {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.replace(/^www\./, '');
    if (PLATFORM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return false;
    // Exactly news@news.<the site's domain, or a parent of it> (Phase 3): the newsletter account on the newsletter
    // subdomain of the mail domain. A From on the parent domain itself needs Stalwart's from-rule v2 (its own owner yes).
    if (fromEmail.slice(0, fromEmail.lastIndexOf('@')).toLowerCase() !== 'news') return false;
    const domain = domainOf(fromEmail);
    if (!domain.startsWith('news.')) return false;
    const base = domain.slice('news.'.length);
    // Never a shared suffix (news@news.co.uk, news@news.github.io): the base must be someone's own domain.
    return !isSharedSuffix(base) && (host === base || host.endsWith(`.${base}`));
  } catch {
    return false;
  }
}

/** The domain of an address, lower case ('' when it has none). */
export const domainOf = (email: string) => (email.includes('@') ? email.slice(email.lastIndexOf('@') + 1).toLowerCase() : '');

/** Submission errors as fixed codes (never the server's own words). */
const SUBMIT_CODES = new Set(['forbiddenFrom', 'forbiddenMailFrom', 'forbiddenToSend', 'invalidEmail', 'tooManyRecipients', 'noRecipients', 'invalidRecipients', 'tooLarge', 'rateLimit', 'invalidProperties']);

/** The JMAP sender (lib/jmap.ts): one request per message, Email/set and EmailSubmission/set together. */
export function jmapSender(cfg: SenderConfig, fetcher: typeof fetch = fetch): CampaignSender {
  const client = new JmapClient(cfg, fetcher);
  let ids: { accountId: string; identityId: string; sentId: string; inboxId: string; junkId?: string } | null = null;

  /** The account, the identity for the From address and the Sent and Inbox mailboxes, once per run. Nothing is sent. */
  async function prepare(): Promise<typeof ids | JmapError> {
    if (ids) return ids;
    const accountId = await client.accountId();
    if (typeof accountId !== 'string') return accountId;
    const r = await client.call([
      ['Identity/get', { accountId }, 'i'],
      ['Mailbox/get', { accountId, properties: ['id', 'role'] }, 'm'],
    ]);
    // Nothing is submitted by these, so even an uncertain answer can be tried again.
    if (!r.ok) return { ...r, retryable: true };
    const identity = responseFor(r.responses, 'i');
    const mailboxes = responseFor(r.responses, 'm');
    const list = (x: [string, Record<string, unknown>] | null) => (x && Array.isArray(x[1].list) ? (x[1].list as Record<string, unknown>[]) : []);
    const id = list(identity).find((i) => typeof i.email === 'string' && i.email.toLowerCase() === cfg.from.email);
    const box = (role: string) => list(mailboxes).find((m) => m.role === role)?.id;
    const sentId = box('sent') ?? box('drafts');
    const inboxId = box('inbox');
    // Bounces can land in Junk too (Phase 3); a server without a Junk mailbox is read from the Inbox only.
    const junkId = box('junk');
    if (!id || typeof id.id !== 'string') return { ok: false, error: 'no_identity' };
    if (typeof sentId !== 'string' || typeof inboxId !== 'string') return { ok: false, error: 'no_mailbox' };
    ids = { accountId, identityId: id.id, sentId, inboxId, ...(typeof junkId === 'string' ? { junkId } : {}) };
    return ids;
  }

  /**
   * A submission the server created: queued, or already finished with (Phase 3, lab, Stalwart 1.2.4). `undoStatus`
   * 'pending' means it is in the queue (even one held by the per-IP cap, which JMAP never signals). 'final' straight
   * away means the server is done with it: either delivered at once, or turned away at RCPT, e.g. its own throttle of
   * 25 an hour per (recipient, sender domain) answers "452 4.4.5". That message is never queued and no bounce ever
   * comes, so it must not count as sent. Its per-recipient `deliveryStatus` says which (read with EmailSubmission/get
   * when the create answer leaves it out):
   * - 'no' with a 4xx reply: nothing went, so it can go back in the queue (retryable);
   * - 'no' with a 5xx reply: failed (never suppressed: no remote server said so);
   * - 'yes', 'queued' or 'unknown' (handed on): sent;
   * - not readable: failed, never retried, so nobody gets it twice.
   */
  async function settled(accountId: string, s: Record<string, unknown>, to: string): Promise<SendOutcome> {
    const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
    let undo: unknown = s.undoStatus;
    let status: unknown = s.deliveryStatus;
    // The create answer without its undoStatus, or 'final' without the recipient's status: read them back.
    if ((typeof undo !== 'string' || (undo === 'final' && !isObj(status))) && typeof s.id === 'string') {
      const g = await client.call([['EmailSubmission/get', { accountId, ids: [s.id], properties: ['undoStatus', 'deliveryStatus'] }, 'g']]).catch(() => null);
      const got = g && g.ok ? responseFor(g.responses, 'g') : null;
      const first = got && got[0] === 'EmailSubmission/get' && Array.isArray(got[1].list) ? (got[1].list as unknown[])[0] : undefined;
      if (isObj(first)) {
        if (typeof undo !== 'string') undo = first.undoStatus;
        if (!isObj(status)) status = first.deliveryStatus;
      }
    }
    // Only 'pending' is queued. 'canceled', a missing or an unknown value: nobody can say it went (review #83).
    if (undo === 'pending') return { ok: true };
    if (undo !== 'final') return { ok: false, error: 'submit_final_unknown' };
    if (!isObj(status)) return { ok: false, error: 'submit_final_unknown' };
    const lower = to.toLowerCase();
    const entry = Object.entries(status).find(([k]) => k.toLowerCase() === lower)?.[1];
    if (!isObj(entry)) return { ok: false, error: 'submit_final_unknown' };
    if (entry.delivered === 'yes' || entry.delivered === 'queued' || entry.delivered === 'unknown') return { ok: true };
    if (entry.delivered !== 'no') return { ok: false, error: 'submit_final_unknown' };
    const reply = typeof entry.smtpReply === 'string' ? entry.smtpReply.trim() : '';
    if (/^4\d\d\b/.test(reply)) return { ok: false, error: 'submit_deferred', retryable: true };
    if (/^5\d\d\b/.test(reply)) return { ok: false, error: 'submit_rcpt_refused' };
    return { ok: false, error: 'submit_final_unknown' };
  }

  const send: CampaignSender['send'] = async (m) => {
    if (m.from.email !== cfg.from.email) return { ok: false, error: 'from_mismatch' };
    const p = await prepare();
    if (!p || 'error' in p) return p ?? { ok: false, error: 'not_ready', retryable: true };
    const headerProps = Object.fromEntries(Object.entries(m.headers).map(([k, v]) => [`header:${k}:asText`, v]));
    const r = await client.call([
      [
        'Email/set',
        {
          accountId: p.accountId,
          create: {
            m: {
              mailboxIds: { [p.sentId]: true },
              keywords: { $seen: true },
              from: [{ name: cfg.from.name, email: cfg.from.email }],
              to: [{ email: m.to }],
              ...(m.replyTo ? { replyTo: [{ email: m.replyTo }] } : {}),
              subject: m.subject,
              ...(m.messageId ? { messageId: [m.messageId] } : {}),
              ...headerProps,
              bodyValues: { t: { value: m.text }, h: { value: m.html } },
              textBody: [{ partId: 't', type: 'text/plain' }],
              htmlBody: [{ partId: 'h', type: 'text/html' }],
            },
          },
        },
        '0',
      ],
      [
        'EmailSubmission/set',
        {
          accountId: p.accountId,
          create: { s: { emailId: '#m', identityId: p.identityId, envelope: { mailFrom: { email: cfg.from.email }, rcptTo: [{ email: m.to }] } } },
          // Nothing piles up in the sending account.
          onSuccessDestroyEmail: ['#s'],
        },
        '1',
      ],
    ]);
    // The submission request. Phase 3 (live config and Stalwart 1.2.4's source): a 429 comes only from Stalwart itself,
    // while authenticating, before the request is read (nothing in front of it answers 429), and so does a 400 JMAP
    // "limit" error (too many requests at once): nothing was taken, so both can go back in the queue. Everything else
    // is uncertain and never retried: a 502 (the connection to Stalwart broke, e.g. its restart after the message was
    // queued), a 503 or 504 (the classic codes of a proxy put in front later), a request that threw or timed out.
    if (!r.ok) return r.error === 'busy_429' || r.error === 'busy_limit' ? { ok: false, error: r.error, retryable: true } : { ok: false, error: r.error };
    const made = responseFor(r.responses, '0');
    if (!made || made[0] !== 'Email/set' || !(made[1].created as Record<string, unknown> | undefined)?.m) return { ok: false, error: 'email_refused' };
    const sub = responseFor(r.responses, '1');
    const createdSub = sub && sub[0] === 'EmailSubmission/set' ? (sub[1].created as Record<string, unknown> | undefined)?.s : undefined;
    if (createdSub && typeof createdSub === 'object') return settled(p.accountId, createdSub as Record<string, unknown>, m.to);
    const type = ((sub?.[1].notCreated as Record<string, { type?: unknown }> | undefined)?.s?.type ?? '') as string;
    if (type === 'rateLimit') {
      // The server's own answer that it took nothing, unlike a bare HTTP 429 from somewhere on the way: the send goes back
      // in the queue and the hour pauses (review #80). Kept as a guard: Phase 3 found Stalwart 1.2.4 never answers an
      // EmailSubmission this way (its per-IP cap holds the message in the queue instead; a per-recipient throttle comes
      // back as a created but 'final' submission, see settled()). The draft it made is deleted, so
      // nothing is left in the sending account.
      const madeId = ((made[1].created as Record<string, { id?: unknown }>).m?.id ?? '') as string;
      if (madeId) await client.call([['Email/set', { accountId: p.accountId, destroy: [madeId] }, 'x']]).catch(() => null);
      return { ok: false, error: 'submit_rateLimit', retryable: true };
    }
    return { ok: false, error: `submit_${SUBMIT_CODES.has(type) ? type : 'refused'}` };
  };

  const mailbox: CampaignMailbox = {
    async list(limit) {
      const p = await prepare();
      if (!p || 'error' in p) return p ?? { ok: false, error: 'not_ready' };
      let calls = 1;
      const r = await client.call([
        // Only messages not judged before: a pile of ones left alone never blocks the queue.
        [
          'Email/query',
          {
            accountId: p.accountId,
            // The Inbox and Junk, only messages not judged before.
            filter: p.junkId
              ? { operator: 'OR', conditions: [{ inMailbox: p.inboxId, notKeyword: SEEN_KEYWORD }, { inMailbox: p.junkId, notKeyword: SEEN_KEYWORD }] }
              : { inMailbox: p.inboxId, notKeyword: SEEN_KEYWORD },
            sort: [{ property: 'receivedAt', isAscending: true }],
            limit: Math.max(limit, MAX_SCAN),
          },
          'q',
        ],
        [
          'Email/get',
          {
            accountId: p.accountId,
            '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
            properties: ['id', 'to', 'receivedAt', 'bodyStructure'],
            bodyProperties: ['partId', 'blobId', 'type', 'size', 'subParts'],
            // Report parts are not text/*, so they never come as bodyValues: each is downloaded (capped) instead.
            fetchAllBodyValues: false,
          },
          'g',
        ],
      ]);
      if (!r.ok) return r;
      const got = responseFor(r.responses, 'g');
      const emails = got && Array.isArray(got[1].list) ? (got[1].list as Record<string, unknown>[]) : [];
      const messages: InboxMessage[] = [];
      // After one failed download the server is struggling: no more downloads this run (those parts are transient too).
      let downloadsDown = false;
      let reportMessages = 0;
      for (const e of emails) {
        if (typeof e.id !== 'string') continue;
        const to = Array.isArray(e.to) ? (e.to as { email?: unknown }[]).map((a) => (typeof a.email === 'string' ? a.email.toLowerCase() : '')).filter(Boolean) : [];
        const flat: Record<string, unknown>[] = [];
        const walk = (part: unknown, depth: number) => {
          if (!part || typeof part !== 'object' || depth > 4 || flat.length > 50) return;
          const pt = part as Record<string, unknown>;
          flat.push(pt);
          if (Array.isArray(pt.subParts)) for (const sp of pt.subParts.slice(0, 20)) walk(sp, depth + 1);
        };
        walk(e.bodyStructure, 0);
        const parts: InboxMessage['parts'] = [];
        const isReport = (pt: Record<string, unknown>) => ['message/delivery-status', 'message/feedback-report'].includes(typeof pt.type === 'string' ? pt.type.toLowerCase() : '');
        // No report part (a reply, spam): nothing downloaded, it never counts toward the limit; only marked judged.
        if (!flat.some(isReport)) {
          messages.push({ id: e.id, to, receivedAt: typeof e.receivedAt === 'string' ? e.receivedAt : '', parts: [] });
          continue;
        }
        // Report messages past the limit wait for the next poll (not returned, so not marked).
        if (reportMessages >= limit) continue;
        reportMessages++;
        // The original message (its Message-ID names the send): its headers only, one per message, never too big.
        const orig = flat.find((pt) => ORIGINAL_TYPES.includes(typeof pt.type === 'string' ? pt.type.toLowerCase() : ''));
        if (orig) {
          const type = String(orig.type).toLowerCase();
          if (typeof orig.blobId !== 'string') parts.push({ type, text: null });
          else if (downloadsDown) parts.push({ type, text: null, transient: true });
          else {
            calls++;
            const got = await client.downloadHead(orig.blobId, type);
            if (got.ok) parts.push({ type, text: got.text });
            else {
              parts.push({ type, text: null, transient: got.transient });
              if (got.transient) downloadsDown = true;
            }
          }
        }
        let reports = 0;
        for (const pt of flat) {
          if (reports >= MAX_REPORT_PARTS) break;
          const type = typeof pt.type === 'string' ? pt.type.toLowerCase() : '';
          if (type !== 'message/delivery-status' && type !== 'message/feedback-report') continue;
          reports++;
          // Too big by its own declared size: not read at all.
          const tooBig = typeof pt.size !== 'number' || pt.size > MAX_PART_BYTES;
          if (tooBig || typeof pt.blobId !== 'string') {
            // Never readable (too big, or nothing to fetch): judged as it is.
            parts.push({ type, text: null });
            continue;
          }
          if (downloadsDown) {
            parts.push({ type, text: null, transient: true });
            continue;
          }
          calls++;
          const got = await client.download(pt.blobId, type);
          if (got.ok) parts.push({ type, text: got.text });
          else {
            parts.push({ type, text: null, transient: got.transient });
            if (got.transient) downloadsDown = true;
          }
        }
        messages.push({ id: e.id, to, receivedAt: typeof e.receivedAt === 'string' ? e.receivedAt : '', parts });
      }
      return { messages, calls };
    },
    async destroy(idsToGo) {
      if (!idsToGo.length) return true;
      const p = await prepare();
      if (!p || 'error' in p) return false;
      const r = await client.call([['Email/set', { accountId: p.accountId, destroy: idsToGo }, 'd']]);
      if (!r.ok) return false;
      const d = responseFor(r.responses, 'd');
      const destroyed = d && Array.isArray(d[1].destroyed) ? (d[1].destroyed as string[]) : [];
      return idsToGo.every((x) => destroyed.includes(x));
    },
    async markSeen(idsSeen) {
      if (!idsSeen.length) return true;
      const p = await prepare();
      if (!p || 'error' in p) return false;
      const update = Object.fromEntries(idsSeen.map((id) => [id, { [`keywords/${SEEN_KEYWORD}`]: true }]));
      const r = await client.call([['Email/set', { accountId: p.accountId, update }, 'k']]);
      if (!r.ok) return false;
      const k = responseFor(r.responses, 'k');
      const updated = (k?.[1].updated ?? {}) as Record<string, unknown>;
      return idsSeen.every((x) => x in updated);
    },
  };

  return { send, from: cfg.from, mailbox };
}

/**
 * The configured sender, behind guarded(), or null: no config (the secret or a var missing), or a From outside the site's
 * own domain. `origin` is the site's public https address (the hourly run passes it; the app reads its own).
 */
export function campaignSender(env?: Env, origin?: string | null, siteName = '', fetcher: typeof fetch = fetch): CampaignSender | null {
  const cfg = senderConfig(env, siteName);
  if (!cfg) return null;
  const e = envOf(env);
  const o = origin === undefined ? (typeof e.NEXT_PUBLIC_SITE_URL === 'string' ? e.NEXT_PUBLIC_SITE_URL : null) : origin;
  if (!fromAllowed(cfg.from.email, o)) return null;
  return guarded(jmapSender(cfg, fetcher));
}
