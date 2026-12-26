import { resolveSiteKey, stableSiteKey } from './sites';
import { siteStatement } from './site-key-db';
import { siteContactScope } from './publish-login-sites';
// The makers directory on publiSH's own Worker (publish.lefthanddev.com/makers, migration 0089). publiSH pulls a
// signed card from every hosted site once a day (lib/signed-market.ts) and keeps it in `makers` and
// `maker_pieces`. Free link cards (kind = 'card') are written by their makers through lib/market-cards.ts and follow
// the same rules: pending until the owner approves, and the owner's Hide holds.
//
// Who decides what shows:
// - A maker shows only while its status is `listed`. Every new maker starts `pending`, and only the owner's
//   Approve (publiSH's /admin/makers) lists it.
// - The owner's Hide holds: the row stays hidden whatever the site answers later (hidden_by = 'owner') until the
//   owner approves it again.
// - A site that turns its opt-in off, or is paused or taken down on the board (an ended trial counts as paused), is
//   hidden by the next pull (hidden_by = 'site'). A site that can't be read, or has left the board, is hidden only
//   once its last good pull is MISSED_DAYS old, so one bad day keeps the card. When it answers with its card again
//   it goes back to `listed` if the owner had approved it before, else to `pending`. A site that has never been
//   listed is never given a row by a refusal.
// - What the site last said is kept in site_off even while the owner hides the row, so a later Approve never lists
//   a shop that has opted out, is paused or has stopped answering.
// - Every pull replaces the card's words, photos and pieces; the owner approves the maker, not one version of it.
//
// A hosted shop's photos and pieces are links to the maker's own site; nothing is copied. A free card's photos are
// in publiSH's own R2 (publish-market). Relative imports only (custom-worker.js).
//
// The pull also asks a shop about its pieces with "Made together" credits (lib/signed-market.ts, the credit check):
// the answer is kept per credit (lib/credits.ts recordCreditCheck) and is what hides a credit, and after 7 days
// deletes it, when its piece has left the shop, however full the card.
import { marketingSites } from './marketing';
import { readDomains } from './custom-domains';
import { reportMaster } from './report-client';
import { siteState } from './hosted-stage';
import { H, siteReportKey } from './signed-report';
import { checkMarketResponse, MARKET_PATH, MAX_BODY, readCard, readCreditPieces, REFRESH_GAP_SEC, signMarketRequest, type Card, type RefreshWhy } from './signed-market';
import { creditSlugsToCheck, recordCreditCheck } from './credits';
import type { CraftSlug } from './market-crafts';
import { readCapped } from './read-capped';

type Db = D1Database;

export type MakerStatus = 'pending' | 'listed' | 'hidden';

export interface MakerPiece {
  name: string;
  priceCents: number | null;
  currency: string;
  photo: string;
  url: string;
}

export interface Maker {
  id: number;
  slug: string;
  /** hosted: a publiSH site; card: a free link card to a shop elsewhere (lib/market-cards.ts). */
  kind: 'hosted' | 'card';
  siteKey: string | null;
  name: string;
  craft: CraftSlug;
  town: string;
  blurb: string;
  portrait: string;
  shopUrl: string;
  toolsNote: string;
  status: MakerStatus;
  hiddenBy: 'owner' | 'site' | null;
  approvedAt: string | null;
  refreshedAt: string | null;
  pieces: MakerPiece[];
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function toMaker(r: Row, pieces: MakerPiece[] = []): Maker {
  return {
    id: Number(r.id),
    slug: str(r.slug),
    kind: r.kind === 'card' ? 'card' : 'hosted',
    siteKey: typeof r.site_key === 'string' ? resolveSiteKey(r.site_key) : null,
    name: str(r.name),
    craft: str(r.craft) as CraftSlug,
    town: str(r.town),
    blurb: str(r.blurb),
    portrait: str(r.portrait),
    shopUrl: str(r.shop_url),
    toolsNote: str(r.tools_note),
    status: str(r.status) as MakerStatus,
    hiddenBy: r.hidden_by === 'owner' || r.hidden_by === 'site' ? r.hidden_by : null,
    approvedAt: typeof r.approved_at === 'string' ? r.approved_at : null,
    refreshedAt: typeof r.refreshed_at === 'string' ? r.refreshed_at : null,
    pieces,
  };
}

const toPiece = (r: Row): MakerPiece => ({
  name: str(r.name),
  priceCents: typeof r.price_cents === 'number' ? r.price_cents : null,
  currency: str(r.currency) || 'USD',
  photo: str(r.photo),
  url: str(r.url),
});

async function piecesFor(db: Db, ids: number[]): Promise<Map<number, MakerPiece[]>> {
  const out = new Map<number, MakerPiece[]>();
  if (!ids.length) return out;
  const { results } = await db
    .prepare(`SELECT * FROM maker_pieces WHERE maker_id IN (${ids.map(() => '?').join(',')}) ORDER BY maker_id, position, id`)
    .bind(...ids)
    .all<Row>();
  for (const r of results ?? []) {
    const id = Number(r.maker_id);
    out.set(id, [...(out.get(id) ?? []), toPiece(r)]);
  }
  return out;
}

// ── What visitors see ─────────────────────────────────────────────────────────────────────────────

/** Listed makers, newest first; one craft's when given. A read error shows none rather than breaking the page. */
export async function listedMakers(db: Db, craft?: CraftSlug): Promise<Maker[]> {
  try {
    const { results } = await db
      .prepare(`SELECT * FROM makers WHERE status = 'listed'${craft ? ' AND craft = ?' : ''} ORDER BY approved_at DESC, id DESC`)
      .bind(...(craft ? [craft] : []))
      .all<Row>();
    const rows = results ?? [];
    const pieces = await piecesFor(db, rows.map((r) => Number(r.id)));
    return rows.map((r) => toMaker(r, pieces.get(Number(r.id)) ?? []));
  } catch (err) {
    console.error('[market] read failed', (err as { name?: string })?.name ?? 'error');
    return [];
  }
}

/** One listed maker with its pieces, or null (pending, hidden or unknown are all the same 404). */
export async function listedMaker(db: Db, slug: string): Promise<Maker | null> {
  const row = await db.prepare(`SELECT * FROM makers WHERE slug = ? AND status = 'listed'`).bind(slug).first<Row>();
  if (!row) return null;
  return toMaker(row, (await piecesFor(db, [Number(row.id)])).get(Number(row.id)) ?? []);
}

/** How many listed makers each craft has (the chips' counts). */
export async function craftCounts(db: Db): Promise<Partial<Record<CraftSlug, number>>> {
  try {
    const { results } = await db.prepare(`SELECT craft, COUNT(*) AS n FROM makers WHERE status = 'listed' GROUP BY craft`).all<{ craft: CraftSlug; n: number }>();
    return Object.fromEntries((results ?? []).map((r) => [r.craft, Number(r.n)]));
  } catch {
    return {};
  }
}

/** The listed makers' slugs, for the sitemap. */
export async function listedSlugs(db: Db): Promise<string[]> {
  try {
    const { results } = await db.prepare(`SELECT slug FROM makers WHERE status = 'listed' ORDER BY slug`).all<{ slug: string }>();
    return (results ?? []).map((r) => r.slug);
  } catch {
    return [];
  }
}

// ── The owner's board ─────────────────────────────────────────────────────────────────────────────

/** A maker on the owner's board: also a free card's address. Only the board gets this; the directory never does. */
export interface BoardMaker extends Maker {
  ownerEmail: string | null;
}

/** Every maker for the board, hosted shops and free cards together: waiting first, then listed, then hidden. */
export async function boardMakers(db: Db): Promise<BoardMaker[]> {
  const { results } = await db
    .prepare(`SELECT * FROM makers ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'listed' THEN 1 ELSE 2 END, created_at DESC, id DESC`)
    .all<Row>();
  const rows = results ?? [];
  const pieces = await piecesFor(db, rows.map((r) => Number(r.id)));
  return rows.map((r) => ({ ...toMaker(r, pieces.get(Number(r.id)) ?? []), ownerEmail: r.kind === 'card' && typeof r.owner_email === 'string' ? r.owner_email : null }));
}

/**
 * Runs the writes with the statement that drops a maker from collab_unlisted once it is listed (the collab board's
 * 90 days off the directory, lib/collab-purge.ts), all in one batch: a maker listed and hidden again between two daily
 * cleanups starts its 90 days over. The clear goes last, so it sees the status the writes set. On a D1 without
 * migration 0094 there is no collab_unlisted (and no board); the batch failed whole, so the writes run again alone.
 */
async function withUnlistedClear(db: Db, writes: D1PreparedStatement[], clear: D1PreparedStatement): Promise<unknown[]> {
  try {
    return await db.batch([...writes, clear]);
  } catch (err) {
    if (!noUnlistedTable(err)) throw err;
    return db.batch(writes);
  }
}

/** True for the error a D1 without migration 0094 gives for collab_unlisted. */
export function noUnlistedTable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such table: collab_unlisted/i.test(msg);
}

/**
 * The owner's Approve: the maker shows from now on, and again whenever its site comes back after opting out. A maker
 * whose site last said it is off (site_off: opted out, paused or not answering, even while the owner was hiding it)
 * stays hidden until the site answers with its card. False: no such maker.
 */
export async function approveMaker(db: Db, id: number, now = new Date()): Promise<boolean> {
  const out = await withUnlistedClear(
    db,
    [
      db
        .prepare(
          `UPDATE makers SET approved_at = ?, status = CASE WHEN site_off = 1 THEN 'hidden' ELSE 'listed' END,
         hidden_by = CASE WHEN site_off = 1 THEN 'site' ELSE NULL END WHERE id = ?`
        )
        .bind(now.toISOString(), id),
    ],
    db.prepare(`DELETE FROM collab_unlisted WHERE maker_id = ? AND EXISTS (SELECT 1 FROM makers WHERE id = ? AND status = 'listed')`).bind(id, id)
  );
  return !!(out[0] as { meta?: { changes?: number } } | undefined)?.meta?.changes;
}

/** The owner's Hide: off the directory at once, and it stays off whatever the site says, until approved again. */
export async function hideMaker(db: Db, id: number): Promise<boolean> {
  const res = (await db.prepare(`UPDATE makers SET status = 'hidden', hidden_by = 'owner' WHERE id = ?`).bind(id).run()) as { meta?: { changes?: number } };
  return !!res?.meta?.changes;
}

// ── The pull ──────────────────────────────────────────────────────────────────────────────────────

/**
 * A site's card as it answered: its card, not listed, or why it couldn't be read. `present`: when the pull asked
 * about credited pieces and the site answered, those still on the shop (absent: unknown).
 */
export type Pulled =
  | { ok: true; card: Card | null; present?: string[] }
  | { ok: false; why: 'no_secret' | 'refused' | 'busy' | 'unsigned' | 'too_big' | 'unreadable' | 'unreachable' };

/**
 * Asks one site for its card (signed with its own key), and checks the answer was signed for this request.
 * `creditSlugs`: the shop's credited pieces to ask about (lib/signed-market.ts, the credit check).
 */
export async function fetchCard(origins: string[], siteKey: string, master: string | null, fetcher: typeof fetch = fetch, creditSlugs: string[] = [], fetchBase = origins[0]): Promise<Pulled> {
  if (!master) return { ok: false, why: 'no_secret' };
  try {
    const key = await siteReportKey(master, siteKey);
    const headers = await signMarketRequest(key, siteKey, undefined, creditSlugs);
    const res = await fetcher(`${fetchBase}${MARKET_PATH}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (res.status === 429) return { ok: false, why: 'busy' };
    if (!res.ok) return { ok: false, why: 'refused' };
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BODY) return { ok: false, why: 'too_big' };
    const body = await readCapped(res, MAX_BODY);
    if (body === null) return { ok: false, why: 'too_big' };
    if (!(await checkMarketResponse(key, headers[H.nonce], body, res.headers.get(H.sig) ?? ''))) return { ok: false, why: 'unsigned' };
    const raw = JSON.parse(body) as { listed?: unknown };
    if (raw?.listed === false) return { ok: true, card: null };
    const card = readCard(raw, origins);
    const present = readCreditPieces(raw, creditSlugs);
    return card ? { ok: true, card, ...(present ? { present } : {}) } : { ok: false, why: 'unreadable' };
  } catch {
    return { ok: false, why: 'unreachable' };
  }
}

/** A response body as text, or null once it passes `max` bytes (lib/read-capped.ts). */
export { readCapped };

/**
 * Keeps a site's fresh card: a new maker is pending; a returning one gets the status its approval gives it. The card
 * and its pieces are written together (one batch), so a failure leaves the maker as it was.
 */
export async function storeCard(db: Db, siteKey: string, card: Card, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await withUnlistedClear(
    db,
    [
      siteStatement(
        db,
        `INSERT INTO makers (slug, kind, site_key, name, craft, town, blurb, portrait, shop_url, tools_note, status, refreshed_at, site_off)
           VALUES (?, 'hosted', ?site, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 0)
           ON CONFLICT(site_key) DO UPDATE SET
             name = excluded.name, craft = excluded.craft, town = excluded.town, blurb = excluded.blurb,
             portrait = excluded.portrait, shop_url = excluded.shop_url, tools_note = excluded.tools_note,
             refreshed_at = excluded.refreshed_at, site_off = 0,
             status = CASE WHEN makers.hidden_by = 'owner' THEN 'hidden' WHEN makers.approved_at IS NOT NULL THEN 'listed' ELSE 'pending' END,
             hidden_by = CASE WHEN makers.hidden_by = 'owner' THEN 'owner' ELSE NULL END`,
        stableSiteKey(siteKey), siteKey, card.name, card.craft, card.town, card.blurb, card.portrait, card.shopUrl, card.toolsNote, at,
      ),
      siteStatement(db, 'DELETE FROM maker_pieces WHERE maker_id = (SELECT id FROM makers WHERE site_key = ?site)', siteKey),
      ...card.pieces.map((p, i) =>
        siteStatement(
          db,
          `INSERT INTO maker_pieces (maker_id, name, price_cents, currency, photo, url, position)
             SELECT id, ?, ?, ?, ?, ?, ? FROM makers WHERE site_key = ?site`,
          p.name, p.priceCents, p.currency, p.photo, p.url, i, siteKey,
        )
      ),
    ],
    // A returning site whose approval lists it again (lib/collab-purge.ts: its 90 days off start over).
    siteStatement(db, `DELETE FROM collab_unlisted WHERE maker_id IN (SELECT id FROM makers WHERE site_key = ?site AND status = 'listed')`, siteKey)
  );
}

/** Hides a site's row for the site's own reason; a row the owner hid keeps the owner's hide. site_off is set on both. */
const SITE_OFF = `UPDATE makers SET site_off = 1,
  status = CASE WHEN hidden_by = 'owner' THEN status ELSE 'hidden' END,
  hidden_by = CASE WHEN hidden_by = 'owner' THEN 'owner' ELSE 'site' END`;

/** A site that is not listed (opted out, paused): hidden, unless the owner already hid it. No new row. */
export async function hideFromSite(db: Db, siteKey: string): Promise<void> {
  await siteStatement(db, `${SITE_OFF} WHERE site_key = ?site`, siteKey).run();
}

/** How long a site may fail to answer before its card is hidden (the owner's choice, 2026-12-11). */
export const MISSED_DAYS = 3;

/**
 * A site that could not be read (down, refused, a bad answer): its card stays as it was until its last good pull
 * (refreshed_at) is MISSED_DAYS old, so one bad day does not take a maker out of the directory. Then it is hidden
 * as if it had said "not listed". A site that clearly says "not listed" is hidden at once (hideFromSite).
 */
export async function hideIfLongMissed(db: Db, siteKey: string, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - MISSED_DAYS * 86_400_000).toISOString();
  await siteStatement(db, `${SITE_OFF} WHERE site_key = ?site AND (refreshed_at IS NULL OR refreshed_at < ?)`, siteKey, cutoff).run();
}

export interface PullTarget {
  key: string;
  /** The site's lefthanddev address first, then its own domain once verified. */
  origins: string[];
  /** Scoped test base, including any path. */
  fetchBase?: string;
  /** Paused (an ended trial too) or taken down on the board: never listed, and not asked. */
  off: boolean;
}

/** Every hosted site publiSH pulls: the board's clients (lib/marketing.ts marketingSites), with their own domains. */
export async function pullTargets(db: Db, now = new Date(), env: { PUBLISH_LOGIN_SITES?: unknown } = {}): Promise<PullTarget[]> {
  const scope = siteContactScope(env);
  const [sites, domains, ledger] = await Promise.all([
    marketingSites(db, now),
    readDomains(db),
    db
      .prepare('SELECT site_key, status, trial_ends_at, billing, stripe_subscription_id FROM hosted_sites')
      .all<{ site_key: string; status: string; trial_ends_at: string | null; billing: string | null; stripe_subscription_id: string | null }>()
      .then((r) => new Map((r.results ?? []).map((x) => [resolveSiteKey(x.site_key), x])))
      .catch(() => new Map<string, never>()),
  ]);
  return sites.flatMap((s) => {
    const base = scope.base(s.key, s.url);
    if (!base) return [];
    const d = domains.get(s.key);
    const own = d?.status === 'verified' && d.hostname ? [`https://${d.hostname}`] : [];
    const row = ledger.get(s.key);
    // The same rule as the site itself (lib/hosted-stage.ts): an ended trial is paused.
    const state = row ? siteState({ status: row.status, trialEndsAt: row.trial_ends_at, billing: row.billing ?? '', stripeSubscriptionId: row.stripe_subscription_id ?? '' }, now) : 'open';
    return [{ key: s.key, origins: scope.active ? [new URL(base).origin] : [new URL(s.url).origin, ...own], off: state !== 'open', ...(scope.active ? { fetchBase: base } : {}) }];
  });
}

/** Pulls one site and applies what it said. */
export async function pullSite(db: Db, t: PullTarget, master: string | null, now = new Date(), fetcher: typeof fetch = fetch): Promise<'listed' | 'not_listed' | Exclude<Pulled, { ok: true }>['why']> {
  if (t.off) {
    await hideFromSite(db, t.key);
    return 'not_listed';
  }
  const asked = await creditSlugsToCheck(db, t.key).catch(() => [] as string[]);
  const got = await fetchCard(t.origins, t.key, master, fetcher, asked, t.fetchBase);
  // No secret on publiSH: nothing was asked, so nothing is known about the site. Leave its row as it is.
  if (!got.ok && got.why === 'no_secret') return 'no_secret';
  if (got.ok && got.card) {
    await storeCard(db, t.key, got.card, now);
    if (got.present) {
      await recordCreditCheck(db, t.key, asked, got.present, now).catch((err) => console.error('[market] credit check not kept', err?.name ?? 'error'));
    }
    return 'listed';
  }
  if (got.ok) {
    await hideFromSite(db, t.key);
    return 'not_listed';
  }
  await hideIfLongMissed(db, t.key, now);
  return got.why;
}

/**
 * The daily pull (custom-worker.js scheduled(), publiSH's Worker only): every hosted site, five at a time. A maker
 * whose site is no longer on the board is treated like a site that can't be read: hidden once MISSED_DAYS old.
 */
export async function pullMarket(db: Db, env: Record<string, unknown>, now = new Date(), fetcher: typeof fetch = fetch): Promise<Record<string, number>> {
  const master = reportMaster(env);
  if (!master) return { no_secret: 1 };
  const scope = siteContactScope(env);
  const targets = await pullTargets(db, now, env);
  const counts: Record<string, number> = {};
  for (let i = 0; i < targets.length; i += 5) {
    const done = await Promise.allSettled(targets.slice(i, i + 5).map((t) => pullSite(db, t, master, now, fetcher)));
    for (const d of done) {
      const k = d.status === 'fulfilled' ? d.value : 'error';
      counts[k] = (counts[k] ?? 0) + 1;
    }
  }
  if (scope.active) return counts;
  const asked = new Set(targets.map((t) => t.key));
  const { results } = await db.prepare(`SELECT site_key FROM makers WHERE kind = 'hosted' AND site_key IS NOT NULL`).all<{ site_key: string }>();
  for (const r of results ?? []) {
    if (asked.has(resolveSiteKey(r.site_key))) continue;
    await hideIfLongMissed(db, r.site_key, now);
    counts.gone = (counts.gone ?? 0) + 1;
  }
  return counts;
}

// ── Refresh now ───────────────────────────────────────────────────────────────────────────────────

/**
 * A site's "Refresh now" (app/api/publish/market-refresh): the nonce's first use, then at most one per site in
 * REFRESH_GAP_SEC. An opt-out ask (the owner just unticked the listing) skips the gap while publiSH still holds the
 * site's card as in (site_off = 0), so its Ask AI is not kept waiting; once the pull has hidden it, the gap applies
 * again. 'ok': pull it now.
 */
export async function claimRefresh(db: Db, siteKey: string, nonce: string, nowSec = Math.floor(Date.now() / 1000), why: RefreshWhy = ''): Promise<'ok' | 'replay' | 'too_soon'> {
  await db.prepare('DELETE FROM market_refresh_nonces WHERE seen_at < ?').bind(nowSec - 3600).run();
  const fresh = (await db.prepare('INSERT OR IGNORE INTO market_refresh_nonces (nonce, seen_at) VALUES (?, ?)').bind(nonce, nowSec).run()) as { meta?: { changes?: number } };
  if (!fresh?.meta?.changes) return 'replay';
  const held = why === 'optout' && !!(await siteStatement(db, 'SELECT 1 AS x FROM makers WHERE site_key = ?site AND site_off = 0', siteKey).first<{ x: number }>());
  const took = (await siteStatement(
    db,
    `INSERT INTO market_refreshes (site_key, asked_at) VALUES (?site, ?)
       ON CONFLICT(site_key) DO UPDATE SET asked_at = excluded.asked_at WHERE market_refreshes.asked_at <= ?`,
    siteKey, nowSec, held ? nowSec : nowSec - REFRESH_GAP_SEC,
  )
    .run()) as { meta?: { changes?: number } };
  return took?.meta?.changes ? 'ok' : 'too_soon';
}
