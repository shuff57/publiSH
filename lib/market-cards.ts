// Free link cards on the makers directory (publish.lefthanddev.com/makers/new, migration 0093). Anyone can have a
// card that links to their shop anywhere (Etsy, their own site...). publiSH's Worker only (SITE=showcase).
//
// Sign-in is an emailed one-time link, with no password and no account. It is NOT the hosted owners' login
// (lib/publish-lhd.ts):
// - The token is random, only its SHA-256 is stored, it works once and for 15 minutes (card_logins).
// - The link carries it in the #fragment, and the page posts it with a button, so a mail scanner that opens links
//   can't use it up. The link is built from the configured site address, never from the request.
// - The session cookie (__Host-, HttpOnly, Secure, SameSite=Lax) lasts 2 hours; only its SHA-256 is stored.
// - Asking for a link is rate-limited per address (hashed) and per IP, and the answer is the same whether or not the
//   address has a card: every address gets the same email, which opens the card form.
//
// The card follows the directory's rules (lib/market.ts): it starts `pending`, only the owner's Approve lists it,
// and the owner's Hide holds through any edit. An edit to a listed card's words or photos stays listed, as a hosted
// shop's re-pull does; a new shop link sends it back to `pending` until the owner approves it again (owner decision,
// 2026-12-11). One card per address. Deleting it removes the row, its pieces, its photos in R2 and its sessions at once.
//
// The same link also signs in hosted shops' owners to the makers' collab board (lib/collab.ts): see
// requestSignInLink. Such a sign-in is for the board only and never opens or edits a card.
//
// Photos live in the publish-market R2 bucket under cards/<folder>/, served from publiSH itself (app/makers/photo).
// The folder is random, kept per address in card_photo_folders, so nobody can tell from a photo's address whose it
// is. A card may only use photos under its own folder. A photo is public only while a listed card uses it; its maker
// sees their own. Uploads that never made it onto a card go with the daily sweep (lib/card-purge.ts). The collab
// board's photos live in the same bucket under collab/, served only by the board's own route (lib/collab-photo.ts).
import { checkRateLimit, clientIp } from './rate-limit';
import { isCraft, type CraftSlug } from './market-crafts';
import type { MakerStatus } from './market';
import type { EtsyListing } from './etsy-import';
import { deleteFolder, listObjects } from './card-purge';
import { CARD_LIMITS, CARD_PHOTO_PATH, CARD_PIECES_MAX, type CardInput, type CardPiece } from './market-cards-shared';

export { CARD_LIMITS, CARD_PHOTO_PATH, CARD_PIECES_MAX, type CardInput, type CardPiece };

type Db = D1Database;

export const CARD_COOKIE = '__Host-publish_card';
/** Two hours, then a new link. */
export const CARD_SESSION_SEC = 2 * 60 * 60;
/** A sign-in link works for 15 minutes. */
export const LINK_TTL_SEC = 15 * 60;
/** Photos a card may hold in R2 at once, saved or not (old ones go on each save). */
export const CARD_PHOTOS_MAX = 40;
export const CARD_PHOTO_ROOT = 'cards/';

// ── Small helpers ─────────────────────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomToken = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const nowSec = () => Math.floor(Date.now() / 1000);

/** A plain, sane address in lower case, or null. */
export function normEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  // The last label: letters, or an internationalised one in its punycode form (xn--...).
  if (e.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.(?:[a-z]{2,}|xn--[a-z0-9-]{1,59})$/.test(e)) return null;
  return e;
}

/** An outside link: https only, a real host name, no user or password. The cleaned address, or null. */
export function httpsUrl(raw: unknown, max = 500): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > max) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.') || u.hostname.endsWith('.localhost')) return null;
  return u.toString();
}

// ── Sign-in links ─────────────────────────────────────────────────────────────────────────────────

/**
 * Checks the limits for one link request: per IP, then per address (hashed, so rate_limits never holds an address).
 * False: too many just now. The answer never depends on whether the address has a card.
 */
export async function linkAllowed(db: Db, req: Request, email: string, nowMs = Date.now()): Promise<boolean> {
  const ip = clientIp(req);
  if (ip && !(await checkRateLimit(db, 'cardLink', ip, nowMs)).allowed) return false;
  return (await checkRateLimit(db, 'cardLinkEmail', await sha256(`card-link:${email}`), nowMs)).allowed;
}

/**
 * A fresh sign-in token for this address. Only its hash is stored. `makerId`: a hosted shop's maker row the link signs
 * in as, for the collab board only (migration 0094); none for a card maker.
 */
export async function issueLink(db: Db, email: string, now = nowSec(), makerId: number | null = null): Promise<string> {
  const token = randomToken();
  const hash = await sha256(token);
  try {
    await db.prepare('INSERT INTO card_logins (token_hash, email, expires_at, maker_id) VALUES (?, ?, ?, ?)').bind(hash, email, now + LINK_TTL_SEC, makerId).run();
  } catch (err) {
    if (!noMakerColumn(err)) throw err;
    // Before migration 0094 there is no board. A hosted shop's address gets no link at all: a plain card link would let
    // its owner start a card on it, which then wins over the shop for good (see signInMaker). The token is returned
    // unstored, so the visitor gets the same answer and the same email, and the link opens nothing.
    if (makerId !== null) return token;
    // No hosted shop matched: a plain card link, as before.
    await db.prepare('INSERT INTO card_logins (token_hash, email, expires_at) VALUES (?, ?, ?)').bind(hash, email, now + LINK_TTL_SEC).run();
  }
  return token;
}

/**
 * True for the error a D1 without migration 0094 gives for card_logins.maker_id or card_sessions.maker_id. The card
 * sign-in then works as it did before 0094 (card makers only, no board), so code shipped ahead of the migration
 * doesn't sign every card maker out. Any other error is still an error.
 */
export function noMakerColumn(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such column: maker_id|has no column named maker_id/i.test(msg);
}

/** A preview's made-up editor address (migration 0063): never reachable, so it never signs anyone in. */
export const PREVIEW_ADDRESS = /@preview\.lefthanddev\.com$/i;

/**
 * Every hosted shop whose ledger address is this one, in ANY status (pending, listed or hidden): listed ones first,
 * then the lowest id. A preview's made-up address never counts. Never shown to the person asking.
 */
export async function hostedShopsForEmail(db: Db, email: string): Promise<{ id: number; name: string; status: string }[]> {
  const e = email.trim().toLowerCase();
  if (!e || PREVIEW_ADDRESS.test(e)) return [];
  const { results } = await db
    .prepare(
      `SELECT m.id, m.name, m.status FROM makers m JOIN hosted_sites h ON h.site_key = m.site_key
        WHERE m.kind = 'hosted' AND lower(trim(h.editor_email)) = ? ORDER BY (m.status = 'listed') DESC, m.id`
    )
    .bind(e)
    .all<{ id: number; name: string; status: string }>();
  return (results ?? []).map((r) => ({ id: Number(r.id), name: String(r.name ?? ''), status: String(r.status ?? '') }));
}

/**
 * Which maker row a link for this address signs in as: null for a card maker (or anyone new), else a hosted shop's
 * row for the collab board. THE RULE when one address is both: an existing card wins, and otherwise any hosted shop
 * with this ledger address, whatever its status, means no card link. So a card is never edited by a hosted sign-in,
 * and a hosted owner can't start a card with the address their shop uses, even while the shop is pending or hidden
 * (that card would then win and lock the shop off the board for good). A shop that isn't listed gets a board-only
 * session that the board turns away until the shop is approved (lib/collab.ts boardAccess: not_approved). With
 * several shops on one address, a listed one first, then the lowest id; the board names the others. Both lookups
 * always run, the visitor gets the same answer and email whatever they find, and a failure falls back to a card link.
 */
async function signInMaker(db: Db, email: string, forMaker: number | null = null): Promise<number | null> {
  try {
    const [card, hosted] = await Promise.all([
      db.prepare(`SELECT 1 AS x FROM makers WHERE kind = 'card' AND owner_email = ?`).bind(email).first(),
      hostedShopsForEmail(db, email),
    ]);
    // A link asked for from a "Made together" request email (`for`: the hosted shop it was about) signs in as that
    // shop, if this address is its ledger address; else as usual. What is stored is the only difference: the answer
    // and the email stay the same (lib/credits.ts signedInScope).
    if (forMaker !== null && hosted.some((h) => h.id === forMaker)) return forMaker;
    return card ? null : (hosted[0]?.id ?? null);
  } catch (err) {
    console.error('[cards] hosted lookup failed', err instanceof Error ? err.name : 'error');
    return null;
  }
}

/** The emailed link: the configured address, the token in the #fragment (never sent to any server by the browser). */
export function linkUrl(siteUrl: string, token: string): string {
  return `${siteUrl.replace(/\/$/, '')}/makers/signin#t=${token}`;
}

/**
 * One request for a sign-in link: the one place that decides what happens. It checks the limits, then emails the
 * link. Every address that passes the limits gets the same email and the same answer, whether or not it has a card
 * or is a hosted shop's owner. The hosted-owner lookup (signInMaker) changes only what the link opens (the collab
 * board as that shop, and which one shop its "Made together" credits act for), never the answer, the email or the
 * limits. `forMaker`: the hosted shop a credit request email was about (/makers/new?for=<id>).
 */
export async function requestSignInLink(
  db: Db,
  req: Request,
  email: string,
  { siteUrl, send, forMaker = null }: { siteUrl: string; send: (to: string, link: string) => Promise<{ success: boolean }>; forMaker?: number | null }
): Promise<'sent' | 'busy' | 'not_sent'> {
  if (!(await linkAllowed(db, req, email))) return 'busy';
  const token = await issueLink(db, email, nowSec(), await signInMaker(db, email, forMaker));
  return (await send(email, linkUrl(siteUrl, token))).success ? 'sent' : 'not_sent';
}

/** Who a sign-in is for: the address, and a hosted shop's maker row (collab board only) or null for a card maker. */
export interface SignIn {
  email: string;
  makerId: number | null;
}

/** Uses a token once: who it signs in, or null when unknown, used or expired. */
export async function redeemSignIn(db: Db, token: unknown, now = nowSec()): Promise<SignIn | null> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const hash = await sha256(token);
  const spend = (returning: string) =>
    db
      .prepare(`UPDATE card_logins SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING ${returning}`)
      .bind(now, hash, now)
      .first<{ email: string; maker_id?: number | null }>();
  let row: { email: string; maker_id?: number | null } | null;
  try {
    row = await spend('email, maker_id');
  } catch (err) {
    // Before 0094 (see noMakerColumn): the statement failed whole, so the link is still unused here.
    if (!noMakerColumn(err)) throw err;
    row = await spend('email');
  }
  return row ? { email: row.email, makerId: typeof row.maker_id === 'number' ? row.maker_id : null } : null;
}

/** Uses a token once: its address, or null when unknown, used or expired. */
export async function redeemLink(db: Db, token: unknown, now = nowSec()): Promise<string | null> {
  return (await redeemSignIn(db, token, now))?.email ?? null;
}

// ── Sessions ──────────────────────────────────────────────────────────────────────────────────────

export const sessionCookie = (value: string, maxAge = CARD_SESSION_SEC) => `${CARD_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
export const clearedCookie = () => sessionCookie('', 0);

/** Starts a session; the Set-Cookie value to send. `makerId`: a hosted owner's board-only session (see issueLink). */
export async function startSession(db: Db, email: string, now = nowSec(), makerId: number | null = null): Promise<string> {
  const value = randomToken();
  const hash = await sha256(value);
  try {
    await db.prepare('INSERT INTO card_sessions (id_hash, email, expires_at, maker_id) VALUES (?, ?, ?, ?)').bind(hash, email, now + CARD_SESSION_SEC, makerId).run();
  } catch (err) {
    if (!noMakerColumn(err)) throw err;
    // Before 0094 (see noMakerColumn) a link can only have been a card maker's.
    await db.prepare('INSERT INTO card_sessions (id_hash, email, expires_at) VALUES (?, ?, ?)').bind(hash, email, now + CARD_SESSION_SEC).run();
  }
  return sessionCookie(value);
}

function cookieValue(header: string | null | undefined): string | null {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === CARD_COOKIE) {
      const val = v.join('=');
      return /^[A-Za-z0-9_-]{40,60}$/.test(val) ? val : null;
    }
  }
  return null;
}

/** Who this browser is signed in as (a card maker, or a hosted owner for the board), or null. */
export async function sessionSignIn(db: Db, cookieHeader: string | null | undefined, now = nowSec()): Promise<SignIn | null> {
  const v = cookieValue(cookieHeader);
  if (!v) return null;
  try {
    const hash = await sha256(v);
    const read = (cols: string) =>
      db.prepare(`SELECT ${cols} FROM card_sessions WHERE id_hash = ? AND expires_at > ?`).bind(hash, now).first<{ email: string; maker_id?: number | null }>();
    const row = await read('email, maker_id').catch((err) => {
      // Before 0094 (see noMakerColumn): every session is a card maker's.
      if (noMakerColumn(err)) return read('email');
      throw err;
    });
    return row ? { email: row.email, makerId: typeof row.maker_id === 'number' ? row.maker_id : null } : null;
  } catch {
    return null;
  }
}

/**
 * The signed-in card maker's address, or null. A hosted owner's board-only session is null here, so it never opens,
 * makes or edits a card.
 */
export async function sessionEmail(db: Db, cookieHeader: string | null | undefined, now = nowSec()): Promise<string | null> {
  const s = await sessionSignIn(db, cookieHeader, now);
  return s && s.makerId === null ? s.email : null;
}

/** Signs out this browser. */
export async function endSession(db: Db, cookieHeader: string | null | undefined): Promise<void> {
  const v = cookieValue(cookieHeader);
  if (v) await db.prepare('DELETE FROM card_sessions WHERE id_hash = ?').bind(await sha256(v)).run();
}

/** Expired links and sessions, and photo folders no card uses (the daily cron, lib/card-purge.ts). */
export { purgeCardLogins, sweepCardPhotos } from './card-purge';

// ── The card ──────────────────────────────────────────────────────────────────────────────────────

/** `cards/<folder>/` for a folder id. */
const prefixOf = (folder: string) => `${CARD_PHOTO_ROOT}${folder}/`;

/**
 * This address's photo folder in R2, made the first time it is needed: a random id kept in card_photo_folders, never
 * worked out from the address, so a list of addresses can't be matched to photos.
 */
export async function photoPrefix(db: Db, email: string, now = nowSec()): Promise<string> {
  await db
    .prepare('INSERT OR IGNORE INTO card_photo_folders (email, folder, created_at) VALUES (?, ?, ?)')
    .bind(email, hex(crypto.getRandomValues(new Uint8Array(12))), now)
    .run();
  const row = await db.prepare('SELECT folder FROM card_photo_folders WHERE email = ?').bind(email).first<{ folder: string }>();
  if (!row) throw new Error('card photo folder missing');
  return prefixOf(row.folder);
}

/** This address's photo folder if it has one; never makes one. */
export async function existingPhotoPrefix(db: Db, email: string): Promise<string | null> {
  const row = await db.prepare('SELECT folder FROM card_photo_folders WHERE email = ?').bind(email).first<{ folder: string }>();
  return row ? prefixOf(row.folder) : null;
}
const PHOTO_KEY = /^cards\/[a-f0-9]{24}\/[a-f0-9]{24}\.(jpg|png|webp)$/;
export const isCardPhotoKey = (k: unknown): k is string => typeof k === 'string' && PHOTO_KEY.test(k);
export const photoUrl = (key: string) => `${CARD_PHOTO_PATH}${key}`;
export const newPhotoKey = (prefix: string) => `${prefix}${hex(crypto.getRandomValues(new Uint8Array(12)))}`;


/** The card as its maker edits it: every status, with its photo keys. Never shown to anyone else. */
export interface OwnCard extends CardInput {
  id: number;
  slug: string;
  status: MakerStatus;
  hiddenBy: 'owner' | 'site' | null;
}


const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').trim() : '').slice(0, max);

/**
 * Checks what the editor sent. `prefix`: this maker's photo folder; a photo anywhere else is refused, so nobody can
 * put another card's photos on theirs.
 */
export function validateCard(body: unknown, prefix: string): { ok: true; card: CardInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = text(b.name, CARD_LIMITS.name);
  if (!name) return { ok: false, error: 'Add your name or your shop’s name.' };
  if (!isCraft(b.craft)) return { ok: false, error: 'Pick a craft.' };
  const shopUrl = httpsUrl(b.shopUrl);
  if (!shopUrl) return { ok: false, error: 'Add your shop’s link. It needs to start with https://.' };
  const toolsNote = text(b.toolsNote, CARD_LIMITS.toolsNote);
  if (!toolsNote) return { ok: false, error: 'Say what tools you use, AI included. One line is enough.' };
  const raw = Array.isArray(b.pieces) ? b.pieces : [];
  if (raw.length > CARD_PIECES_MAX) return { ok: false, error: `A card shows at most ${CARD_PIECES_MAX} pieces.` };
  const pieces: CardPiece[] = [];
  for (const [i, p] of raw.entries()) {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    const n = i + 1;
    const pname = text(o.name, CARD_LIMITS.pieceName);
    if (!pname) return { ok: false, error: `Piece ${n} needs a name.` };
    if (!isCardPhotoKey(o.photoKey) || !o.photoKey.startsWith(prefix)) return { ok: false, error: `Piece ${n} needs a photo of the real thing.` };
    let price: number | null = null;
    if (o.price !== null && o.price !== undefined && o.price !== '') {
      const v = typeof o.price === 'string' ? Number(o.price) : o.price;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000) return { ok: false, error: `Piece ${n}’s price isn’t a price.` };
      price = Math.round(v * 100) / 100;
    }
    const rawUrl = typeof o.url === 'string' ? o.url.trim() : '';
    const url = rawUrl ? httpsUrl(rawUrl) : '';
    if (url === null) return { ok: false, error: `Piece ${n}’s link needs to start with https://.` };
    const currency = typeof o.currency === 'string' && /^[A-Z]{3}$/.test(o.currency) ? o.currency : 'USD';
    pieces.push({ name: pname, price, currency, url, photoKey: o.photoKey });
  }
  return { ok: true, card: { name, craft: b.craft, town: text(b.town, CARD_LIMITS.town), blurb: text(b.blurb, CARD_LIMITS.blurb), shopUrl, toolsNote, pieces } };
}

type Row = Record<string, unknown>;

/** This address's card, whatever its status, or null. */
export async function ownCard(db: Db, email: string): Promise<OwnCard | null> {
  const m = await db.prepare(`SELECT * FROM makers WHERE kind = 'card' AND owner_email = ?`).bind(email).first<Row>();
  if (!m) return null;
  const { results } = await db.prepare('SELECT * FROM maker_pieces WHERE maker_id = ? ORDER BY position, id').bind(Number(m.id)).all<Row>();
  return {
    id: Number(m.id),
    slug: String(m.slug),
    status: m.status as MakerStatus,
    hiddenBy: m.hidden_by === 'owner' || m.hidden_by === 'site' ? m.hidden_by : null,
    name: String(m.name),
    craft: m.craft as CraftSlug,
    town: String(m.town ?? ''),
    blurb: String(m.blurb ?? ''),
    shopUrl: String(m.shop_url),
    toolsNote: String(m.tools_note ?? ''),
    pieces: (results ?? []).map((p) => ({
      name: String(p.name),
      price: typeof p.price_cents === 'number' ? p.price_cents / 100 : null,
      currency: String(p.currency ?? 'USD'),
      url: String(p.url) === String(m.shop_url) ? '' : String(p.url),
      photoKey: String(p.photo_key ?? ''),
    })),
  };
}

/** A fresh slug: the name, then a random tail, so it never matches a hosted shop's site key or another card. */
export function cardSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  const tail = hex(crypto.getRandomValues(new Uint8Array(3)));
  return `${base || 'maker'}-${tail}`;
}

/**
 * The public links a card's pieces point to, as a set: each written the one way httpsUrl writes it, and a piece with
 * no link of its own (stored as the shop link) left out. Order doesn't count.
 */
function pieceLinks(urls: string[], shopUrl: string): Set<string> {
  const shop = httpsUrl(shopUrl) ?? shopUrl;
  const out = new Set<string>();
  for (const u of urls) {
    const n = httpsUrl(u) ?? u;
    if (n && n !== shop) out.add(n);
  }
  return out;
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * Saves this address's card: a new one starts `pending`; an edit keeps its status (listed stays listed, the owner's
 * Hide holds, pending stays pending), except that a listed card whose public links change goes back to `pending`
 * until the owner approves it again (`review`): a new shop link, or a piece link added, removed or changed. Words,
 * photos and the pieces' order stay live. The card and its pieces are written together.
 */
export async function saveCard(db: Db, email: string, card: CardInput): Promise<{ created: boolean; status: MakerStatus; slug: string; review?: boolean }> {
  const have = await db
    .prepare(`SELECT id, slug, status, shop_url FROM makers WHERE kind = 'card' AND owner_email = ?`)
    .bind(email)
    .first<{ id: number; slug: string; status: MakerStatus; shop_url: string }>();
  const pieceRows = (makerId: string) =>
    card.pieces.map((p, i) =>
      db
        .prepare(`INSERT INTO maker_pieces (maker_id, name, price_cents, currency, photo, url, position, photo_key) SELECT id, ?, ?, ?, ?, ?, ?, ? FROM makers WHERE ${makerId}`)
        .bind(p.name, p.price === null ? null : Math.round(p.price * 100), p.currency, photoUrl(p.photoKey), p.url || card.shopUrl, i, p.photoKey, email)
    );
  if (have) {
    // Piece links are public links too, so a change to the set of them is a change the owner looks at.
    const { results: before } = await db.prepare('SELECT url FROM maker_pieces WHERE maker_id = ?').bind(have.id).all<{ url: string }>();
    const linksMoved = !sameSet(
      pieceLinks((before ?? []).map((r) => String(r.url ?? '')), String(have.shop_url ?? '')),
      pieceLinks(card.pieces.map((p) => p.url), card.shopUrl)
    );
    // status is worked out from the row as it was: a listed card whose shop link or piece links change waits for the
    // owner again.
    await db.batch([
      db
        .prepare(
          `UPDATE makers SET name = ?, craft = ?, town = ?, blurb = ?, shop_url = ?, tools_note = ?, refreshed_at = ?,
             status = CASE WHEN status = 'listed' AND (shop_url IS NOT ? OR ?) THEN 'pending' ELSE status END
           WHERE id = ? AND kind = 'card'`
        )
        .bind(card.name, card.craft, card.town, card.blurb, card.shopUrl, card.toolsNote, new Date().toISOString(), card.shopUrl, linksMoved ? 1 : 0, have.id),
      db.prepare('DELETE FROM maker_pieces WHERE maker_id = ?').bind(have.id),
      ...pieceRows(`kind = 'card' AND owner_email = ?`),
    ]);
    const now = await db.prepare('SELECT status FROM makers WHERE id = ?').bind(have.id).first<{ status: MakerStatus }>();
    const status = now?.status ?? have.status;
    return { created: false, status, slug: have.slug, ...(have.status === 'listed' && status === 'pending' ? { review: true } : {}) };
  }
  for (let tries = 0; ; tries++) {
    const slug = cardSlug(card.name);
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO makers (slug, kind, owner_email, name, craft, town, blurb, portrait, shop_url, tools_note, status, refreshed_at, site_off)
             VALUES (?, 'card', ?, ?, ?, ?, ?, '', ?, ?, 'pending', ?, 0)`
          )
          .bind(slug, email, card.name, card.craft, card.town, card.blurb, card.shopUrl, card.toolsNote, new Date().toISOString()),
        ...pieceRows(`kind = 'card' AND owner_email = ?`),
      ]);
      return { created: true, status: 'pending', slug };
    } catch (err) {
      // A slug taken by chance: try another tail. An address that already has a card (two tabs): it is an edit.
      if (tries >= 3) throw err;
      if (await db.prepare(`SELECT 1 AS x FROM makers WHERE owner_email = ?`).bind(email).first()) return saveCard(db, email, card);
    }
  }
}

/** How many photos this card holds in R2 now. */
export async function photoCount(bucket: R2Bucket, prefix: string): Promise<number> {
  return (await listObjects(bucket, prefix)).length;
}

/** How long an upload no saved card uses is kept anyway, so a save in one tab can't take a photo another tab just added. */
export const UNUSED_PHOTO_GRACE_MS = 60 * 60 * 1000;

/**
 * Removes the photos under this card's folder that the saved card doesn't use, once they are older than `graceMs`
 * (an hour): a photo just added in another open tab, not saved yet, stays. An object with no upload time counts as old.
 */
export async function dropUnusedPhotos(
  bucket: R2Bucket,
  prefix: string,
  keep: Iterable<string>,
  { graceMs = UNUSED_PHOTO_GRACE_MS, now = Date.now() }: { graceMs?: number; now?: number } = {}
): Promise<number> {
  const used = new Set(keep);
  const gone = (await listObjects(bucket, prefix)).filter((o) => !used.has(o.key) && (o.uploaded === null || now - o.uploaded >= graceMs)).map((o) => o.key);
  if (gone.length) await bucket.delete(gone);
  return gone.length;
}

/** A maker's collab board photos in R2 (lib/collab-photo.ts). The trailing slash keeps collab/1/ off collab/10/. */
export const collabFolder = (makerId: number) => `collab/${makerId}/`;

/**
 * Deletes this address's card at once, or what there is of it: its pieces, its row, its photo folder (in the database
 * and every photo in R2, whatever its age), its collab board posts (with the row) and their photos, its sign-in links
 * and sessions, and the email log's record of its sign-in emails and of board replies sent to it. Works with no saved
 * card too (photos added but never saved). True when there was a card. A photo a failed R2 delete leaves behind goes
 * with the daily sweeps (lib/card-purge.ts, lib/collab-purge.ts).
 */
export async function deleteCard(db: Db, bucket: R2Bucket | null, email: string): Promise<boolean> {
  const m = await db.prepare(`SELECT id FROM makers WHERE kind = 'card' AND owner_email = ?`).bind(email).first<{ id: number }>();
  const prefix = await existingPhotoPrefix(db, email);
  if (bucket && prefix) await deleteFolder(bucket, prefix);
  if (bucket && m) await deleteFolder(bucket, collabFolder(Number(m.id)));
  await db.batch([
    ...(m ? [db.prepare('DELETE FROM maker_pieces WHERE maker_id = ?').bind(m.id), db.prepare(`DELETE FROM makers WHERE id = ? AND kind = 'card'`).bind(m.id)] : []),
    db.prepare('DELETE FROM card_photo_folders WHERE email = ?').bind(email),
    db.prepare('DELETE FROM card_sessions WHERE email = ?').bind(email),
    db.prepare('DELETE FROM card_logins WHERE email = ?').bind(email),
    db.prepare(`DELETE FROM email_log WHERE kind IN ('card_signin', 'collab_reply') AND to_email = ?`).bind(email),
  ]);
  return !!m;
}

/**
 * Whether a card photo may be shown, and how: `public` while a listed card uses it, `own` when it is in the signed-in
 * maker's own folder (saved or not), else null (a 404, the same as a photo that isn't there).
 */
export async function photoAccess(db: Db, key: string, email: string | null): Promise<'public' | 'own' | null> {
  if (!isCardPhotoKey(key)) return null;
  const listed = await db
    .prepare(`SELECT 1 AS x FROM maker_pieces p JOIN makers m ON m.id = p.maker_id WHERE p.photo_key = ? AND m.kind = 'card' AND m.status = 'listed' LIMIT 1`)
    .bind(key)
    .first();
  if (listed) return 'public';
  if (!email) return null;
  const prefix = await existingPhotoPrefix(db, email);
  return prefix && key.startsWith(prefix) ? 'own' : null;
}

/**
 * Whether a saved card's piece uses this photo, whatever the card's status: what the platform owner may see on
 * /admin/makers before approving it (app/makers/photo). An upload no card uses is false.
 */
export async function cardUsesPhoto(db: Db, key: string): Promise<boolean> {
  if (!isCardPhotoKey(key)) return false;
  const used = await db
    .prepare(`SELECT 1 AS x FROM maker_pieces p JOIN makers m ON m.id = p.maker_id WHERE p.photo_key = ? AND m.kind = 'card' LIMIT 1`)
    .bind(key)
    .first();
  return !!used;
}

// ── Bring in from Etsy ────────────────────────────────────────────────────────────────────────────

/** The listings a card takes from Etsy's download (lib/etsy-import.ts): the first CARD_PIECES_MAX, in file order. */
export function cardListingsFromEtsy(listings: EtsyListing[]): EtsyListing[] {
  return listings.slice(0, CARD_PIECES_MAX);
}
