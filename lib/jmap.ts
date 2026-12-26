// Email campaigns, step 5 (PR B): talking JMAP to our shared mail server as the site's sending account (spec "Sending"; since 2026-12-12 its newsletter-only address: JMAP EmailSubmission
// over HTTPS, a dedicated sending account, its app password in the Worker secret MAIL_SEND_TOKEN). Plain fetch, relative
// imports only (the Worker's hourly run uses it). Tests use a fake server.
//
// THE CREDENTIAL never leaves the configured server: every request is made with redirect: 'manual' and a timeout, and the
// session's apiUrl and downloadUrl must be https on the configured JMAP origin or the client refuses to work. Errors
// are fixed codes only: no response body, header or credential is ever returned, stored or logged.
//
// LAB CHECKS (★, can't be verified from here): Basic auth with the app password (MAIL_SEND_USER, default the From
// address); bounces+… subaddresses delivering to the sending account; DSN/ARF parts arriving as bodyValues or only as
// blobs (both handled); per-request limits; Stalwart refusing a From outside the account's own addresses.

export const TIMEOUT_MS = 10_000;
/** The most a downloaded report part may be (a DSN or ARF report is small). */
export const MAX_PART_BYTES = 64 * 1024;
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail', 'urn:ietf:params:jmap:submission'];

export interface JmapConfig {
  /** https origin of the client's server, e.g. https://mail.client.example (session at /.well-known/jmap). */
  url: string;
  user: string;
  token: string;
}

export type JmapError = { ok: false; error: string; retryable?: boolean };
type Session = { apiUrl: string; downloadUrl: string; accountId: string };

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/** A JMAP connection for one run: the session is fetched once, lazily. */
export class JmapClient {
  private session: Session | null = null;
  private readonly origin: string;
  private readonly auth: string;

  constructor(
    cfg: JmapConfig,
    private readonly fetcher: typeof fetch = fetch
  ) {
    this.origin = new URL(cfg.url).origin;
    this.auth = `Basic ${b64(`${cfg.user}:${cfg.token}`)}`;
  }

  /**
   * The download template's host must be written out in full (no placeholder before the path starts) and, normalised
   * by the URL parser (default port, letter case, no user@host trick), be the configured origin.
   */
  private downloadTemplateOk(tpl: string): boolean {
    const head = /^https:\/\/[^/{}?#]+\//i.exec(tpl);
    if (!head) return false;
    try {
      return new URL(head[0]).origin === this.origin && this.sameOrigin(tpl.replace(/\{[^}]*\}/g, 'x'));
    } catch {
      return false;
    }
  }

  /** Only https on the configured origin ever gets the credential. */
  private sameOrigin(u: string): boolean {
    try {
      const p = new URL(u);
      return p.protocol === 'https:' && p.origin === this.origin;
    } catch {
      return false;
    }
  }

  private async request(url: string, init: { method: 'GET' | 'POST'; body?: string }): Promise<Response> {
    if (!this.sameOrigin(url)) throw Object.assign(new Error('off_origin'), { code: 'off_origin' });
    return this.fetcher(url, {
      method: init.method,
      headers: { Authorization: this.auth, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** The session, or an error. Nothing has been sent when this fails, so it is always retryable except a bad server. */
  async getSession(): Promise<Session | JmapError> {
    if (this.session) return this.session;
    let res: Response;
    const wellKnown = `${this.origin}/.well-known/jmap`;
    try {
      res = await this.request(wellKnown, { method: 'GET' });
    } catch {
      return { ok: false, error: 'session_unreachable', retryable: true };
    }
    // Stalwart answers the well-known address with a redirect (Phase 3: 307 to /jmap/session, live and lab). Exactly
    // one is followed, and only to https on the configured origin: the credential never goes anywhere else.
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      let next: string;
      try {
        next = new URL(res.headers.get('Location') ?? '', wellKnown).href;
      } catch {
        return { ok: false, error: 'session_off_origin' };
      }
      if (!res.headers.get('Location') || !this.sameOrigin(next)) return { ok: false, error: 'session_off_origin' };
      try {
        res = await this.request(next, { method: 'GET' });
      } catch {
        return { ok: false, error: 'session_unreachable', retryable: true };
      }
    }
    if (res.status !== 200) return { ok: false, error: `session_http_${res.status}`, retryable: true };
    let s: { apiUrl?: unknown; downloadUrl?: unknown; primaryAccounts?: Record<string, unknown> };
    try {
      s = (await res.json()) as typeof s;
    } catch {
      return { ok: false, error: 'session_bad', retryable: true };
    }
    const accountId = s.primaryAccounts?.['urn:ietf:params:jmap:mail'];
    if (typeof s.apiUrl !== 'string' || typeof s.downloadUrl !== 'string' || typeof accountId !== 'string') return { ok: false, error: 'session_bad', retryable: true };
    // The server must not point the credential anywhere else. The download template must start with the configured
    // origin itself (no placeholder in the host: https://mail.{blobId}.example would pass after substitution).
    if (!this.sameOrigin(s.apiUrl) || !this.downloadTemplateOk(s.downloadUrl)) return { ok: false, error: 'session_off_origin' };
    this.session = { apiUrl: s.apiUrl, downloadUrl: s.downloadUrl, accountId };
    return this.session;
  }

  /**
   * One API request. Whether a failure may be tried again is the caller's call (lib/campaign-sender.ts): before anything
   * is submitted every failure can be; on the submission request none can (a throw, a timeout, a proxy's 503 may all come
   * after the server took the message). The session itself is the only failure marked retryable here.
   */
  async call(methodCalls: unknown[]): Promise<{ ok: true; responses: [string, Record<string, unknown>, string][] } | JmapError> {
    const s = await this.getSession();
    if ('error' in s) return s;
    let res: Response;
    try {
      res = await this.request(s.apiUrl, { method: 'POST', body: JSON.stringify({ using: USING, methodCalls }) });
    } catch {
      return { ok: false, error: 'request_uncertain' };
    }
    if (res.status === 429 || res.status === 503) return { ok: false, error: `busy_${res.status}` };
    // A 400 whose problem type is JMAP's "limit" (RFC 8620 3.6.1). Only maxConcurrentRequests passes with time
    // ('busy_limit'); any other limit (maxSizeRequest, maxCallsInRequest) never will ('limit_exceeded').
    if (res.status === 400) {
      const p = await res.json().then((x) => (x && typeof x === 'object' ? (x as { type?: unknown; limit?: unknown }) : null), () => null);
      if (p?.type !== 'urn:ietf:params:jmap:error:limit') return { ok: false, error: 'http_400' };
      return { ok: false, error: p.limit === 'maxConcurrentRequests' ? 'busy_limit' : 'limit_exceeded' };
    }
    if (res.status !== 200) return { ok: false, error: `http_${res.status}` };
    try {
      const body = (await res.json()) as { methodResponses?: unknown };
      if (!Array.isArray(body.methodResponses)) return { ok: false, error: 'response_bad' };
      return { ok: true, responses: body.methodResponses as [string, Record<string, unknown>, string][] };
    } catch {
      return { ok: false, error: 'response_bad' };
    }
  }

  async accountId(): Promise<string | JmapError> {
    const s = await this.getSession();
    return 'error' in s ? s : s.accountId;
  }

  /**
   * A blob's text, capped at MAX_PART_BYTES. `transient`: it couldn't be read this time (the server failed, timed out,
   * or answered other than 200), so it may be read later; otherwise it is too big to read, ever.
   */
  /**
   * A blob's HEADERS only (an attached original message): read up to its first blank line, at most MAX_PART_BYTES, and
   * the rest never fetched. A message whose headers alone pass the cap is not readable (not transient).
   */
  async downloadHead(blobId: string, type: string): Promise<{ ok: true; text: string } | { ok: false; transient: boolean }> {
    const s = await this.getSession();
    if ('error' in s) return { ok: false, transient: true };
    const url = s.downloadUrl
      .replace('{accountId}', encodeURIComponent(s.accountId))
      .replace('{blobId}', encodeURIComponent(blobId))
      .replace('{type}', encodeURIComponent(type))
      .replace('{name}', 'part');
    try {
      const res = await this.request(url, { method: 'GET' });
      if (res.status !== 200) return { ok: false, transient: true };
      const text = await readHead(res, MAX_PART_BYTES);
      return text === null ? { ok: false, transient: false } : { ok: true, text };
    } catch {
      return { ok: false, transient: true };
    }
  }

  async download(blobId: string, type: string): Promise<{ ok: true; text: string } | { ok: false; transient: boolean }> {
    const s = await this.getSession();
    if ('error' in s) return { ok: false, transient: true };
    const url = s.downloadUrl
      .replace('{accountId}', encodeURIComponent(s.accountId))
      .replace('{blobId}', encodeURIComponent(blobId))
      .replace('{type}', encodeURIComponent(type))
      .replace('{name}', 'part');
    try {
      const res = await this.request(url, { method: 'GET' });
      if (res.status !== 200) return { ok: false, transient: true };
      const text = await readCapped(res, MAX_PART_BYTES);
      return text === null ? { ok: false, transient: false } : { ok: true, text };
    } catch {
      return { ok: false, transient: true };
    }
  }
}

/**
 * A message's headers from a response body: read until the first blank line (the stream then cancelled), at most `max`
 * bytes. null when no blank line comes within `max` (headers that big are not read).
 */
export async function readHead(res: Response, max: number): Promise<string | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  // The headers, only if they end within `max` bytes (however the body arrives in pieces).
  const within = (head: string) => (enc.encode(head).byteLength <= max ? head : null);
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += dec.decode(value, { stream: true });
      const end = text.search(/\r?\n\r?\n/);
      if (end >= 0) return within(text.slice(0, end));
      if (bytes > max) return null;
    }
    text += dec.decode();
    const end = text.search(/\r?\n\r?\n/);
    return within(end >= 0 ? text.slice(0, end) : text);
  } finally {
    reader.cancel().catch(() => {});
  }
}

/**
 * A response body as text, read only up to `max` bytes: refused by its Content-Length first, and the stream cancelled
 * once it passes `max`. null when it is bigger.
 */
export async function readCapped(res: Response, max: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** The response to one method call, by its call id. */
export function responseFor(responses: [string, Record<string, unknown>, string][], callId: string): [string, Record<string, unknown>] | null {
  const r = responses.find((x) => Array.isArray(x) && x[2] === callId);
  return r ? [r[0], r[1]] : null;
}
