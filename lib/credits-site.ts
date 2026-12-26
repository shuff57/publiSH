// A hosted shop's side of the "Made together" credits (lib/credits.ts on publiSH). The shop asks publiSH with a signed
// GET (lib/signed-credits.ts) and keeps the last good answer in its own D1 (made_together_cache, migration 0111). Its
// pages only ever read that copy, so a publiSH outage never slows or breaks them: a failed fetch keeps the last
// answer, and a shop that has never had one shows nothing.
//
// Why a GET from the site, not the daily market pull: the pull is publiSH asking the site for its card, signed by
// the site, with no query and no body, so data only travels site → publiSH there. Credits travel the other way and
// change when a partner answers, so the shop asks for them itself: when a page finds its copy more than STALE_SEC old
// (after the page is sent, at most once in STALE_SEC), and at once from Admin → Pieces after an ask or a remove.
//
// Asking a maker for a credit (Admin → Pieces → a piece → Made with…) is a signed POST; publiSH takes the shop from the
// signature, builds the piece's link itself, and emails the partner.
//
// A piece the owner deletes, archives, hides or unpublishes takes its credits with it, and a rename or a new main photo
// follows to publiSH: the admin's save notes it in made_together_outbox (one row a piece, the latest change wins) and
// sends it after the answer (a signed POST, action 'piece'). Best effort: the save never waits on publiSH. One caller
// at a time sends the outbox (drainOutbox claims it in one statement); a row publiSH didn't take (not reached, not on
// its board yet, or a publiSH too old to know 'piece') backs off, 1 minute doubling to 6 hours, and the send stops at
// the first such row, so a refusing publiSH costs a handful of signed calls an hour. A row over 3 days old is dropped:
// publiSH stops showing a credit on a piece its daily pull no longer finds (lib/credits.ts PIECE_GONE), and deletes it
// after 7 days of that, so a change that never got through is covered there.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { H, ownReportKey } from '@/lib/signed-report';
import { checkCreditAnswer, CREDITS_PATH, MAX_ANSWER, signCreditRequest } from '@/lib/signed-credits';
import { readCapped } from '@/lib/read-capped';
import { plain, safeHttps } from '@/lib/signed-market';
import { site } from '@/lib/site';
import { stableSiteKey } from '@/lib/sites';
import { later } from '@/lib/later';
import { getPublicPiece } from '@/lib/catalog';
import { siteOrigin } from '@/lib/page-meta';
import { absolutePhoto } from '@/lib/market-listing';
import { SHOW_MAX_AGE_SEC } from '@/lib/credits-site-purge';
import { siteContactScope } from '@/lib/publish-login-sites';
import type { CreditState, HiddenWhy, SiteAnswer } from '@/lib/credits';

export { SHOW_MAX_AGE_SEC };
export const STALE_SEC = 60 * 60;
/** The admin's list asks publiSH again only when its copy is older than this, so a busy owner keeps the hour's quota. */
export const ADMIN_FRESH_SEC = 60;
/** After the admin's ask didn't work, it waits this long before asking again (a page waits STALE_SEC). */
export const ADMIN_RETRY_SEC = 15 * 60;
/** An outbox row older than this is dropped unsent (publiSH's pull covers it, lib/credits.ts PIECE_GONE). */
export const OUTBOX_MAX_AGE_MS = 3 * 86_400_000;
/** The first back-off after a try publiSH didn't take; it doubles each time, up to OUTBOX_MAX_BACKOFF_MS. */
export const OUTBOX_BACKOFF_MS = 60_000;
export const OUTBOX_MAX_BACKOFF_MS = 6 * 3600_000;
/** Rows one send takes on. */
const OUTBOX_BATCH = 10;
/** How long one caller holds the outbox (each call is cut off at 5 seconds); then another may take it. */
const DRAIN_LEASE_MS = 90_000;
/**
 * With no copy of publiSH's answer to go by (never fetched, or emptied at 3 days), the outbox takes changes only while
 * it holds fewer rows than this: publiSH may have credits on any piece, but a bulk edit mustn't queue the whole shop.
 */
export const OUTBOX_BLIND_CAP = 20;
const DEFAULT_BASE = 'https://publish.lefthanddev.com';
export const EMPTY_ANSWER: SiteAnswer = { me: null, makers: [], sold: [], helped: [], asked: [] };

type Link = { key: string | null; siteKey: string; base?: string };

const nowSec = () => Math.floor(Date.now() / 1000);
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []) as Record<string, unknown>[];
const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const STATES: CreditState[] = ['pending', 'accepted', 'declined', 'expired', 'removed'];
const WHYS: HiddenWhy[] = ['off_market', 'piece_gone'];
const originOf = (base: string | undefined) => {
  try {
    return new URL(base || DEFAULT_BASE).origin;
  } catch {
    return DEFAULT_BASE;
  }
};

/**
 * Reads publiSH's answer (after its signature checked out): every link checked again, the words plain text. `base`:
 * the publiSH this shop asks (its TRIAL_STATUS_URL); links back to the directory and photos must be on it, so the
 * shop's /maker page loads images from publiSH only (lib/maker-csp.ts).
 */
export function readAnswer(raw: unknown, base: string = DEFAULT_BASE): SiteAnswer {
  const origin = originOf(base);
  /** A link back to publiSH's directory: only ever publiSH's own maker pages. */
  const marketHref = (v: unknown) => {
    const u = safeHttps(v);
    return u && u.origin === origin && /^\/makers\/m\/[a-z0-9-]{1,63}$/.test(u.pathname) ? u.href : '';
  };
  /** A photo publiSH serves: a credit's kept copy or a card's photo, nowhere else. */
  const photo = (v: unknown) => {
    const u = safeHttps(v);
    return u && u.origin === origin && /^\/makers\/(credit-photo\/\d{1,12}|photo\/cards\/[a-f0-9/]+\.(jpg|png|webp))$/.test(u.pathname) && !u.search ? u.href : '';
  };
  const o = (raw ?? {}) as Record<string, unknown>;
  const me = o.me && typeof o.me === 'object' ? { listed: (o.me as { listed?: unknown }).listed === true } : null;
  return {
    me,
    makers: arr(o.makers)
      .map((m) => ({ id: id(m.id), name: plain(m.name, 80), craft: plain(m.craft, 20) }))
      .filter((m) => m.id && m.name)
      .slice(0, 500),
    sold: arr(o.sold)
      .map((c) => {
        const p = (c.partner ?? {}) as Record<string, unknown>;
        return { id: id(c.id), slug: typeof c.slug === 'string' && SLUG.test(c.slug) ? c.slug : '', partner: { name: plain(p.name, 80), href: marketHref(p.href) } };
      })
      .filter((c) => c.id && c.slug && c.partner.name && c.partner.href),
    helped: arr(o.helped)
      .map((c) => {
        const s = (c.seller ?? {}) as Record<string, unknown>;
        return { id: id(c.id), name: plain(c.name, 80), photo: photo(c.photo), url: safeHttps(c.url)?.href ?? '', seller: { name: plain(s.name, 80), href: marketHref(s.href) } };
      })
      .filter((c) => c.id && c.name && c.url && c.seller.name && c.seller.href)
      .slice(0, 50),
    asked: arr(o.asked)
      .map((c) => ({
        id: id(c.id),
        slug: typeof c.slug === 'string' && SLUG.test(c.slug) ? c.slug : '',
        partnerId: id(c.partnerId),
        partner: plain(c.partner, 80),
        state: STATES.includes(c.state as CreditState) ? (c.state as CreditState) : 'pending',
        hidden: c.hidden === true,
        why: WHYS.includes(c.why as HiddenWhy) ? (c.why as HiddenWhy) : null,
      }))
      .filter((c) => c.id && c.slug),
  };
}

// ── The copy this shop keeps ──────────────────────────────────────────────────────────────────────

/** The shop's last good answer, or the empty one. Never throws: a page must render whatever happens. */
export async function cachedCredits(db: D1Database, base = publishLink().base): Promise<SiteAnswer & { fetchedAt: number }> {
  if (testScope()) return { ...EMPTY_ANSWER, fetchedAt: 0 };
  try {
    const row = await db.prepare('SELECT body, fetched_at FROM made_together_cache WHERE id = 1').first<{ body: string; fetched_at: number }>();
    if (!row?.body) return { ...EMPTY_ANSWER, fetchedAt: 0 };
    return { ...readAnswer(JSON.parse(row.body), base), fetchedAt: Number(row.fetched_at) || 0 };
  } catch {
    return { ...EMPTY_ANSWER, fetchedAt: 0 };
  }
}

/** What the shop's pages show: its copy's credits, or none once the copy is older than SHOW_MAX_AGE_SEC. Never throws. */
export async function pageCredits(db: D1Database, now = nowSec()): Promise<Pick<SiteAnswer, 'sold' | 'helped'>> {
  const c = await cachedCredits(db);
  return c.fetchedAt > now - SHOW_MAX_AGE_SEC ? { sold: c.sold, helped: c.helped } : { sold: [], helped: [] };
}

/** This shop's key and publiSH's address, from the Worker's env (as Admin → Settings → Refresh now reads them). */
function testScope(): boolean {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return siteContactScope(cf, process.env).active;
}

export function publishLink(): Link {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  const env = process.env as Record<string, unknown>;
  const base = typeof cf.TRIAL_STATUS_URL === 'string' ? cf.TRIAL_STATUS_URL : typeof env.TRIAL_STATUS_URL === 'string' ? env.TRIAL_STATUS_URL : DEFAULT_BASE;
  return { key: siteContactScope(cf, process.env).active ? null : ownReportKey(cf, env), siteKey: site().key, base };
}

/** One signed call to publiSH; the parsed answer when it is signed for this request, else null. */
async function call(link: Link, method: 'GET' | 'POST', body: string, fetcher: typeof fetch): Promise<{ status: number; data: unknown } | null> {
  if (!link.key) return null;
  try {
    const siteKey = stableSiteKey(link.siteKey);
    const headers = await signCreditRequest(link.key, siteKey, method, body);
    const base = (link.base || DEFAULT_BASE).replace(/\/$/, '');
    const res = await fetcher(`${base}${CREDITS_PATH}?site=${encodeURIComponent(siteKey)}`, {
      method,
      headers: method === 'POST' ? { ...headers, 'content-type': 'application/json' } : headers,
      ...(method === 'POST' ? { body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (Number(res.headers.get('content-length') ?? 0) > MAX_ANSWER) return null;
    const text = await readCapped(res, MAX_ANSWER);
    if (text === null || !(await checkCreditAnswer(link.key, headers[H.nonce], text, res.headers.get(H.sig) ?? ''))) return null;
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return null;
  }
}

/**
 * Asks publiSH for this shop's credits and keeps a good answer. False: nothing changed (no key, publiSH down, an
 * unsigned answer); the last answer stays. `startedMs` is taken before the fetch, in milliseconds, and an answer asked
 * for earlier than the one kept never replaces it, even within the same second (two refreshes can finish in either
 * order). Two asked for in the same millisecond: the last to land is kept.
 */
export async function refreshCredits(db: D1Database, link: Link, fetcher: typeof fetch = fetch, startedMs = Date.now()): Promise<boolean> {
  const got = await call(link, 'GET', '', fetcher);
  if (!got || got.status !== 200) return false;
  const body = JSON.stringify(readAnswer(got.data, link.base));
  const sec = Math.floor(startedMs / 1000);
  await db
    .prepare(
      `INSERT INTO made_together_cache (id, body, fetched_at, fetched_ms, tried_at) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at, fetched_ms = excluded.fetched_ms,
         tried_at = max(made_together_cache.tried_at, excluded.tried_at)
       WHERE excluded.fetched_ms >= made_together_cache.fetched_ms`
    )
    .bind(body, sec, startedMs, sec)
    .run();
  return true;
}

/**
 * Claims the next try at publiSH in one statement, so two callers never both ask: true when the last try is at least
 * `gapSec` old, or `failedGapSec` when the last try didn't bring an answer (tried after the kept answer).
 */
async function claimTry(db: D1Database, now: number, gapSec: number, failedGapSec = gapSec): Promise<boolean> {
  const took = (await db
    .prepare(
      `INSERT INTO made_together_cache (id, tried_at) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET tried_at = excluded.tried_at
       WHERE made_together_cache.tried_at <= ? - CASE WHEN made_together_cache.tried_at > made_together_cache.fetched_at THEN ? ELSE ? END`
    )
    .bind(now, now, failedGapSec, gapSec)
    .run()) as { meta?: { changes?: number } };
  return !!took?.meta?.changes;
}

/**
 * When the copy is more than STALE_SEC old, one caller claims the try (one statement, so two pages don't both ask)
 * and refreshes. False: not claimed, or the refresh didn't work. Never throws.
 */
export async function refreshIfStale(db: D1Database, link: Link, fetcher: typeof fetch = fetch, now = nowSec()): Promise<boolean> {
  try {
    if (!link.key) return false;
    if (!(await claimTry(db, now, STALE_SEC))) return false;
    return await refreshCredits(db, link, fetcher);
  } catch {
    return false;
  }
}

/**
 * The admin's Made with… list: a fresh answer when the copy is over ADMIN_FRESH_SEC old, claimed like a page's try so
 * the panel and the layout's send never double up, and after a try that didn't work only once in ADMIN_RETRY_SEC (a
 * publiSH that refuses this shop costs a few signed calls an hour). Never throws.
 */
export async function refreshForAdmin(db: D1Database, link: Link, fetcher: typeof fetch = fetch, now = nowSec()): Promise<boolean> {
  try {
    if (!link.key) return false;
    if ((await cachedCredits(db, link.base)).fetchedAt > now - ADMIN_FRESH_SEC) return false;
    if (!(await claimTry(db, now, ADMIN_FRESH_SEC, ADMIN_RETRY_SEC))) return false;
    return await refreshCredits(db, link, fetcher);
  } catch {
    return false;
  }
}

/**
 * Called by a page that shows credits: refreshIfStale after the page is sent. The job is handed to waitUntil before
 * anything is awaited, so a claimed try always gets its fetch. Never waits, never throws.
 */
export function refreshSoon(db: D1Database, link: Link, fetcher: typeof fetch = fetch): Promise<boolean | undefined> {
  return later(refreshIfStale(db, link, fetcher));
}

/** What an ask or a remove came to (lib/credits.ts AskResult, plus this side's own). */
export type SiteAskResult = string;

/** Asks a listed maker (publiSH's id) for a credit on one of this shop's pieces. */
export async function askFromSite(link: Link, ask: { partner: number; slug: string; name: string; photo: string }, fetcher: typeof fetch = fetch): Promise<SiteAskResult> {
  if (!link.key) return 'no_key';
  const got = await call(link, 'POST', JSON.stringify({ action: 'ask', ...ask }), fetcher);
  const r = (got?.data as { result?: unknown } | undefined)?.result;
  return typeof r === 'string' ? r : 'unreachable';
}

export async function removeFromSite(link: Link, creditId: number, fetcher: typeof fetch = fetch): Promise<SiteAskResult> {
  if (!link.key) return 'no_key';
  const got = await call(link, 'POST', JSON.stringify({ action: 'remove', id: creditId }), fetcher);
  const r = (got?.data as { result?: unknown } | undefined)?.result;
  return typeof r === 'string' ? r : 'unreachable';
}

// ── A piece that went or changed ──────────────────────────────────────────────────────────────────

/**
 * A piece as the admin had it before a save (lib/catalog.ts getPieceById). `public`: whether it was on the shop then
 * (getPublicPiece's rule), so a piece that comes back is told to publiSH; unknown when absent.
 */
export type PieceBefore = { slug: string; name: string; images: string[]; public?: boolean };

/** A photo publiSH may fetch: an upload on this shop, as a full address on its own origin; anything else, none. */
export function ownPhoto(src: string | undefined): string {
  if (!src || !src.startsWith('/') || src.startsWith('//')) return '';
  return absolutePhoto(src, siteOrigin().replace(/\/$/, ''));
}

/**
 * Whether publiSH may hold credits on this piece: the shop's copy lists it (open, accepted or held). With no copy to
 * go by (never fetched, or emptied after 3 days) any piece may have some, but only while the outbox holds fewer than
 * OUTBOX_BLIND_CAP rows, so an empty copy never queues the whole shop.
 */
async function involved(db: D1Database, slug: string): Promise<boolean> {
  const row = await db.prepare('SELECT body FROM made_together_cache WHERE id = 1').first<{ body: string }>().catch(() => null);
  let a: SiteAnswer | null = null;
  try {
    a = row?.body ? readAnswer(JSON.parse(row.body), publishLink().base) : null;
  } catch {
    a = null;
  }
  if (a) return a.sold.some((c) => c.slug === slug) || a.asked.some((c) => c.slug === slug && (c.state === 'pending' || c.state === 'accepted'));
  const n = await db.prepare('SELECT COUNT(*) AS n FROM made_together_outbox').first<{ n: number }>().catch(() => null);
  return Number(n?.n ?? OUTBOX_BLIND_CAP) < OUTBOX_BLIND_CAP;
}

/**
 * After an admin save: for each piece as it was, whether it is still on the shop (getPublicPiece: visible, not archived,
 * on a published menu) and whether its name or main photo changed; anything publiSH must hear goes in the outbox and is
 * sent after the answer. Never throws: the owner's save is done whatever happens here.
 */
export async function notePieceChanges(db: D1Database, before: PieceBefore[]): Promise<void> {
  try {
    if (!before.length || site().showcase || !publishLink().key) return;
    let queued = 0;
    for (const b of before) {
      const now = await getPublicPiece(db, b.slug).catch(() => null);
      // Gone; back on the shop (its hidden credits show again); or a new name or main photo.
      const change = !now
        ? { gone: 1, name: '', photo: '' }
        : b.public === false || now.piece.name !== b.name || (now.piece.images[0] ?? '') !== (b.images[0] ?? '')
          ? { gone: 0, name: now.piece.name, photo: ownPhoto(now.piece.images[0]) }
          : null;
      if (!change || !(await involved(db, b.slug))) continue;
      // A newer change replaces the row, with a larger queued_at (so a send of the old one can't delete it) and no
      // back-off: it is sent at the next try.
      await db
        .prepare(
          `INSERT INTO made_together_outbox (slug, gone, name, photo, queued_at, attempts, next_try_at) VALUES (?, ?, ?, ?, ?, 0, 0)
           ON CONFLICT(slug) DO UPDATE SET gone = excluded.gone, name = excluded.name, photo = excluded.photo,
             queued_at = max(excluded.queued_at, made_together_outbox.queued_at + 1), attempts = 0, next_try_at = 0`
        )
        .bind(b.slug, change.gone, change.name, change.photo, Date.now())
        .run();
      queued++;
    }
    if (queued) syncPiecesSoon(db);
  } catch (err) {
    console.error('[credits] piece change not noted', (err as { name?: string })?.name ?? 'error');
  }
}

/** The pieces on one menu, as they are now (before a menu save or delete), and whether each is on the shop. */
export async function piecesOfMenu(db: D1Database, menuId: number): Promise<PieceBefore[]> {
  type R = { slug: string; name: string; images: string | null; on_shop: number };
  const { results } = await db
    .prepare(
      `SELECT p.slug, p.name, p.images, (p.visible = 1 AND m.status != 'draft') AS on_shop
         FROM products p JOIN menus m ON m.id = p.menu_id WHERE p.menu_id = ? AND p.archived_at IS NULL`
    )
    .bind(menuId)
    .all<R>()
    .catch(() => ({ results: [] as R[] }));
  return (results ?? []).map((r) => {
    let images: string[] = [];
    try {
      const v = JSON.parse(r.images ?? '[]') as unknown;
      images = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {}
    return { slug: r.slug, name: r.name, images, public: !!Number(r.on_shop) };
  });
}

/** Tells publiSH about one piece: gone (its credits go) or its new name and photo. */
export async function pieceFromSite(link: Link, p: { slug: string; gone: boolean; name: string; photo: string }, fetcher: typeof fetch = fetch): Promise<SiteAskResult> {
  if (!link.key) return 'no_key';
  const got = await call(link, 'POST', JSON.stringify({ action: 'piece', ...p }), fetcher);
  const r = (got?.data as { result?: unknown } | undefined)?.result;
  return typeof r === 'string' ? r : 'unreachable';
}

/** The back-off after the `attempts`-th try publiSH didn't take: 1 minute, doubling, at most 6 hours. */
export const outboxBackoffMs = (attempts: number) => Math.min(OUTBOX_MAX_BACKOFF_MS, OUTBOX_BACKOFF_MS * 2 ** Math.max(0, Math.min(20, attempts - 1)));

/**
 * Sends what the outbox holds that is due (OUTBOX_BATCH at most, oldest first). One caller at a time: the send is
 * claimed in one statement (made_together_cache.drain_at, as refreshIfStale claims its try), so the admin layout and
 * the Made with… panel never send the same rows twice. Each row's try is written before it is sent (attempts, and the
 * back-off as next_try_at); publiSH taking it deletes it, unless the piece changed again meanwhile. A row publiSH
 * didn't take (not reached, an unsigned refusal such as a shop not on its board, or a signed bad_request from a
 * publiSH that doesn't know 'piece' yet) ends the send, and every row waits out its back-off: the rest would fare no
 * better. Rows over
 * OUTBOX_MAX_AGE_MS old are dropped unsent. Returns how many were sent.
 */
export async function drainOutbox(db: D1Database, link: Link, fetcher: typeof fetch = fetch): Promise<number> {
  if (!link.key) return 0;
  const now = Date.now();
  // Nothing due is one small read (the admin layout calls this on every load).
  const due = await db
    .prepare('SELECT 1 AS x FROM made_together_outbox WHERE next_try_at <= ? AND queued_at > ? LIMIT 1')
    .bind(now, now - OUTBOX_MAX_AGE_MS)
    .first()
    .catch(() => null);
  if (!due) return 0;
  const took = (await db
    .prepare(
      `INSERT INTO made_together_cache (id, drain_at) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET drain_at = excluded.drain_at WHERE made_together_cache.drain_at <= ?`
    )
    .bind(now, now - DRAIN_LEASE_MS)
    .run()
    .catch(() => null)) as { meta?: { changes?: number } } | null;
  if (!took?.meta?.changes) return 0;
  let sent = 0;
  try {
    await db.prepare('DELETE FROM made_together_outbox WHERE queued_at <= ?').bind(now - OUTBOX_MAX_AGE_MS).run();
    const { results } = await db
      .prepare('SELECT slug, gone, name, photo, queued_at, attempts FROM made_together_outbox WHERE next_try_at <= ? ORDER BY queued_at, slug LIMIT ?')
      .bind(now, OUTBOX_BATCH)
      .all<{ slug: string; gone: number; name: string; photo: string; queued_at: number; attempts: number }>();
    for (const r of results ?? []) {
      const attempts = Number(r.attempts) + 1;
      const next = Date.now() + outboxBackoffMs(attempts);
      await db.prepare('UPDATE made_together_outbox SET attempts = ?, next_try_at = ? WHERE slug = ? AND queued_at = ?').bind(attempts, next, r.slug, r.queued_at).run();
      let res = await pieceFromSite(link, { slug: r.slug, gone: !!r.gone, name: r.name, photo: r.photo }, fetcher);
      // A publiSH that refuses the photo (not on the addresses it has for this shop) may not have applied the name:
      // sent again without the photo, and delivered only once that is taken.
      if (res === 'bad_photo' && r.photo) res = await pieceFromSite(link, { slug: r.slug, gone: !!r.gone, name: r.name, photo: '' }, fetcher);
      if (res === 'unreachable' || res === 'no_key' || res === 'bad_request' || res === 'bad_photo') {
        // The refusal is publiSH's, not this row's: the whole outbox waits as long, so the next send tries this row
        // first again rather than each row on its own clock.
        await db.prepare('UPDATE made_together_outbox SET next_try_at = max(next_try_at, ?)').bind(next).run();
        break;
      }
      await db.prepare('DELETE FROM made_together_outbox WHERE slug = ? AND queued_at = ?').bind(r.slug, r.queued_at).run();
      sent++;
    }
  } finally {
    await db.prepare('UPDATE made_together_cache SET drain_at = 0 WHERE id = 1 AND drain_at = ?').bind(now).run().catch(() => {});
  }
  if (sent) await refreshCredits(db, link, fetcher).catch(() => false);
  return sent;
}

/** drainOutbox after the answer is sent (after a save, and on each admin load). Never throws. */
export function syncPiecesSoon(db: D1Database): void {
  if (site().showcase) return;
  void later(drainOutbox(db, publishLink()));
}
