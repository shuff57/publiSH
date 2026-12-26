import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// The database half of publiSH's invite-only intake (migration 0072, publish.lefthanddev.com/join). The
// showcase Worker only. The owner makes a one-time invite; the person fills in the form; the owner approves
// the request and runs a command that builds the site (scripts/provision-site.ts --request). The pure
// parts (checking answers, the site key, the command) are in lib/join-request.ts.
import { hashToken } from '@/lib/privacy-confirmation';
import { INVITE_DAYS, chooseSiteKey, cleanAnswers, type JoinAnswers } from '@/lib/join-request';
import { sqlTime } from '@/lib/join-purge';
import { RUNTIME_TEMPLATE_KEYS } from '@/lib/site-config';

type Db = D1Database;

export { sqlTime, purgeJoinData } from '@/lib/join-purge';

const b64url = (bytes: Uint8Array) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** 24 random bytes (192 bits), base64url: 32 characters. */
export const newInviteCode = () => b64url(crypto.getRandomValues(new Uint8Array(24)));

/** A code is only ever shaped like this. Anything else is refused before it touches the database. */
export const looksLikeCode = (c: unknown): c is string => typeof c === 'string' && /^[A-Za-z0-9_-]{32}$/.test(c);

export async function createInvite(db: Db, note: string, now = new Date()): Promise<{ code: string; expiresAt: string }> {
  const code = newInviteCode();
  const expiresAt = sqlTime(new Date(now.getTime() + INVITE_DAYS * 86_400_000));
  await db
    .prepare('INSERT INTO site_invites (code_hash, note, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await hashToken(code), note.replace(/\s+/g, ' ').trim().slice(0, 80), sqlTime(now), expiresAt)
    .run();
  return { code, expiresAt };
}

export type InviteState = 'ok' | 'used' | 'expired' | 'unknown';

export async function inviteState(db: Db, code: unknown, now = new Date()): Promise<InviteState> {
  if (!looksLikeCode(code)) return 'unknown';
  const row = await db
    .prepare('SELECT used_at, expires_at FROM site_invites WHERE code_hash = ?')
    .bind(await hashToken(code))
    .first<{ used_at: string | null; expires_at: string }>();
  if (!row) return 'unknown';
  if (row.used_at) return 'used';
  return row.expires_at > sqlTime(now) ? 'ok' : 'expired';
}

export type Submitted = { ok: true; id: number; answers: JoinAnswers } | { ok: false; reason: 'invite' | 'answers'; error: string };

export const INVITE_PROBLEM = 'This invite link has already been used, has expired, or is not right. Ask for a new one.';

/**
 * The form's submit: uses the invite (once, atomically) and stores the answers. If storing fails after
 * the invite was used, the invite is given back so the person can try again.
 */
export async function submitRequest(db: Db, code: unknown, rawAnswers: unknown, now = new Date()): Promise<Submitted> {
  const cleaned = cleanAnswers(rawAnswers);
  if (!cleaned.ok) return { ok: false, reason: 'answers', error: cleaned.error };
  if (!looksLikeCode(code)) return { ok: false, reason: 'invite', error: INVITE_PROBLEM };
  const hash = await hashToken(code);
  const claimed = await db
    .prepare('UPDATE site_invites SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING id')
    .bind(sqlTime(now), hash, sqlTime(now))
    .first<{ id: number }>();
  if (!claimed) return { ok: false, reason: 'invite', error: INVITE_PROBLEM };
  const a = cleaned.value;
  try {
    const row = await db
      .prepare(
        `INSERT INTO site_requests (invite_id, created_at, name, email, kind, offer, tone, city, hours, owns_domain, domain)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .bind(claimed.id, sqlTime(now), a.name, a.email, a.kind, a.offer, a.tone, a.city, a.hours, a.ownsDomain ? 1 : 0, a.domain)
      .first<{ id: number }>();
    if (!row) throw new Error('no row');
    return { ok: true, id: row.id, answers: a };
  } catch (err) {
    console.error('[join] storing a request failed; giving the invite back', err);
    await db.prepare('UPDATE site_invites SET used_at = NULL WHERE id = ?').bind(claimed.id).run().catch(() => {});
    return { ok: false, reason: 'answers', error: 'We could not save that just now. Please try again.' };
  }
}

export type RequestStatus = 'new' | 'approved' | 'declined' | 'built';

export interface JoinRequest {
  id: number;
  createdAt: string;
  status: RequestStatus;
  answers: JoinAnswers;
  siteKey: string | null;
  template: string;
}

interface Row {
  id: number;
  created_at: string;
  status: RequestStatus;
  name: string;
  email: string;
  kind: JoinAnswers['kind'];
  offer: string;
  tone: JoinAnswers['tone'];
  city: string;
  hours: string;
  owns_domain: number;
  domain: string;
  site_key: string | null;
  template: string;
}

const toRequest = (r: Row): JoinRequest => ({
  id: r.id,
  createdAt: r.created_at,
  status: r.status,
  siteKey: r.site_key === null ? null : resolveSiteKey(r.site_key),
  template: r.template,
  answers: { name: r.name, email: r.email, kind: r.kind, offer: r.offer, tone: r.tone, city: r.city, hours: r.hours, ownsDomain: r.owns_domain === 1, domain: r.domain },
});

export async function listRequests(db: Db): Promise<JoinRequest[]> {
  const { results } = await db.prepare('SELECT * FROM site_requests ORDER BY id DESC LIMIT 100').bind().all<Row>();
  return (results ?? []).map(toRequest);
}

/** Open invites (made, not used, not expired): how many are out there, for the owner's board. */
export async function openInvites(db: Db, now = new Date()): Promise<{ note: string; expiresAt: string }[]> {
  const { results } = await db
    .prepare('SELECT note, expires_at FROM site_invites WHERE used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 50')
    .bind(sqlTime(now))
    .all<{ note: string; expires_at: string }>();
  return (results ?? []).map((r) => ({ note: r.note, expiresAt: r.expires_at }));
}

/** Every key a new site must not take: built-in sites (checked by chooseSiteKey), the ledger and earlier requests. */
async function takenKeys(db: Db): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const sql of ['SELECT site_key AS k FROM hosted_sites', 'SELECT site_key AS k FROM site_requests WHERE site_key IS NOT NULL']) {
    const { results } = await db.prepare(sql).bind().all<{ k: string }>();
    for (const r of results ?? []) taken.add(r.k);
  }
  return taken;
}

/** Puts a provisioned site in the ledger as a preview, with its name when it has none yet. Safe to repeat. */
export async function trackProvisionedSite(db: Db, key: string, name: string): Promise<void> {
  await siteStatement(db, 'INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?site)', key).run();
  const client = name.trim().slice(0, 120);
  if (client) await siteStatement(db, "UPDATE hosted_sites SET client = ? WHERE site_key = ?site AND client = ''", client, key).run();
}

export type Decision = { ok: true; siteKey?: string } | { ok: false; error: string };

/**
 * Approve a new request: the platform picks the site key (the owner picks the template). Approving an approved
 * one picks a new key. Declining works on a new or approved one. "Built" is for an approved one whose site now exists: it blanks every answer, since
 * they now live in the site's own Get started.
 */
export async function decideRequest(db: Db, id: number, action: 'approve' | 'decline' | 'built', opts: { template?: string } = {}, now = new Date()): Promise<Decision> {
  const row = await db.prepare('SELECT * FROM site_requests WHERE id = ?').bind(id).first<Row>();
  if (!row) return { ok: false, error: 'No such request.' };
  const at = sqlTime(now);
  if (action === 'decline') {
    const r = await db.prepare("UPDATE site_requests SET status = 'declined', decided_at = ? WHERE id = ? AND status IN ('new', 'approved') RETURNING id").bind(at, id).first();
    return r ? { ok: true } : { ok: false, error: 'Only a new or approved request can be declined.' };
  }
  if (action === 'built') {
    if (row.status !== 'approved' || !row.site_key) return { ok: false, error: 'Only an approved request can be marked built.' };
    // The site joins the owner board's ledger BEFORE the answers are blanked, and keeps the business name the
    // client typed as its card's name (the owner chose this). Idempotent: pressing Built again changes nothing.
    // The request row is purged after 90 days; the ledger row is what keeps a running trial on the board.
    await trackProvisionedSite(db, row.site_key, row.name);
    const r = await db
      .prepare(
        `UPDATE site_requests SET status = 'built', decided_at = ?, name = '', email = '', offer = '', tone = '', city = '', hours = '', owns_domain = 0, domain = ''
         WHERE id = ? AND status = 'approved' RETURNING id`
      )
      .bind(at, id)
      .first();
    return r ? { ok: true } : { ok: false, error: 'Only an approved request can be marked built.' };
  }
  // A new request is approved; an approved one is approved again to PICK A NEW KEY (the old one is still in
  // site_requests, so it counts as taken). Use it when the script refused the first key.
  if (row.status !== 'new' && row.status !== 'approved') return { ok: false, error: 'Only a new or approved request can be approved.' };
  if (!opts.template || !RUNTIME_TEMPLATE_KEYS.includes(opts.template)) return { ok: false, error: 'Pick a template.' };
  // The unique index on site_key settles a race between two approvals: the loser tries the next free key.
  for (let attempt = 0; attempt < 5; attempt++) {
    const key = chooseSiteKey(row.name, await takenKeys(db));
    try {
      const r = await siteStatement(db, "UPDATE site_requests SET status = 'approved', site_key = ?site, template = ?, decided_at = ? WHERE id = ? AND status IN ('new', 'approved') RETURNING id", key, opts.template, at, id)
        .first();
      return r ? { ok: true, siteKey: key } : { ok: false, error: 'Only a new or approved request can be approved.' };
    } catch {
      /* the key was taken a moment ago: choose again */
    }
  }
  return { ok: false, error: 'Could not find a free site key. Try again.' };
}
