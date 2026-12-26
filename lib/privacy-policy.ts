// Which policy wording this site shows (wording: lib/privacy-kinds.ts). publiSH's own site always has
// its own; any other site has, in this order:
//   1. a lock the platform owner set (lib/sites.ts policyLock, or the owner board's Lock button, which
//      stores site_policy.locked_kind through the signed call in lib/policy-lock.ts),
//   2. the pack its owner picked in Admin → Policies (site_policy.pinned = 1),
//   3. the kind of its last published Home template,
//   4. its lib/sites.ts businessKind.
// Table site_policy (migrations 0057, 0077 and 0082).
import { BUSINESS_KINDS, isBusinessKind, type BusinessKind } from './privacy-kinds';
import { site } from './site';

/** Who chose the wording the site shows: the platform owner's lock, the site owner's pick, or the Home template/start. */
export type PolicyChoice = 'lock' | 'pick' | 'template';

export interface SitePolicy {
  kind: BusinessKind;
  /** When the wording switched for this site (ISO); null while it is the site's starting kind. */
  switchedAt: string | null;
  /** The site owner picked a pack: a Home template no longer switches the wording. */
  pinned: boolean;
  /** The kind of the last published Home template (what "Follow my template" goes back to); null if none yet. */
  templateKind: BusinessKind | null;
  /** The platform owner locked it to this pack; nobody can pick or follow until it is lifted. */
  lock: BusinessKind | null;
  /** Where the lock is set: 'code' (lib/sites.ts, needs a deploy to lift) or 'owner' (the owner board's Lock button). */
  lockBy: 'code' | 'owner' | null;
  /** The wording the site has without the lock (its pick, its Home template or its starting kind). */
  underlying: BusinessKind;
  by: PolicyChoice;
}

/** Stored when a pick is made before the wording ever switched, so the policy keeps its own date. */
const NEVER = '1970-01-01T00:00:00.000Z';

/** The site's starting kind. publiSH's own site has no business kind ('platform'). */
function startingKind(): BusinessKind {
  const k = site().businessKind;
  return isBusinessKind(k) ? k : 'shops';
}

function codeLock(): BusinessKind | null {
  const k = site().policyLock;
  return isBusinessKind(k) ? k : null;
}

interface Row {
  kind: string;
  changed_at: string;
  pinned: number;
  template_kind: string | null;
  locked_kind: string | null;
}

async function readRow(db: D1Database): Promise<Row | null> {
  try {
    return await db.prepare('SELECT kind, changed_at, pinned, template_kind, locked_kind FROM site_policy WHERE id = 1').first<Row>();
  } catch {
    // Before migration 0082 there is no locked_kind; before 0077 the table has only kind and changed_at.
    try {
      const mid = await db.prepare('SELECT kind, changed_at, pinned, template_kind FROM site_policy WHERE id = 1').first<Omit<Row, 'locked_kind'>>();
      return mid && { ...mid, locked_kind: null };
    } catch {
      const old = await db.prepare('SELECT kind, changed_at FROM site_policy WHERE id = 1').first<{ kind: string; changed_at: string }>();
      return old && { ...old, pinned: 0, template_kind: null, locked_kind: null };
    }
  }
}

export async function getSitePolicy(db: D1Database): Promise<SitePolicy> {
  let row: Row | null = null;
  try {
    row = await readRow(db);
  } catch (err) {
    // Before migration 0057 (or a bare `next dev`): the starting kind is still a true policy.
    console.error('[privacy] policy kind read failed; using the starting kind', err);
  }
  const stored = row && isBusinessKind(row.kind) ? row : null;
  const templateKind = stored && isBusinessKind(stored.template_kind) ? stored.template_kind : null;
  const pinned = stored?.pinned === 1;
  const switchedAt = stored && stored.changed_at !== NEVER ? stored.changed_at : null;
  const underlying = stored ? (stored.kind as BusinessKind) : startingKind();
  const fromCode = codeLock();
  const fromOwner = stored && isBusinessKind(stored.locked_kind) ? stored.locked_kind : null;
  const lock = fromCode ?? fromOwner;
  const lockBy = fromCode ? 'code' : fromOwner ? 'owner' : null;
  if (lock) return { kind: lock, switchedAt, pinned, templateKind, lock, lockBy, underlying, by: 'lock' };
  if (stored) return { kind: underlying, switchedAt, pinned, templateKind, lock: null, lockBy: null, underlying, by: pinned ? 'pick' : 'template' };
  return { kind: underlying, switchedAt: null, pinned: false, templateKind, lock: null, lockBy: null, underlying, by: 'template' };
}

/**
 * A Home page published from a template of `kind`. The kind is remembered either way (so "Follow my
 * template" can come back to it), but the wording changes only while nobody has picked or locked it, and
 * nothing changes (not even the date) when the site already has that kind. Never on publiSH's own site.
 * Returns whether the wording switched.
 */
export async function setSitePolicyKind(db: D1Database, kind: BusinessKind, now = new Date()): Promise<boolean> {
  if (site().showcase || !isBusinessKind(kind)) return false;
  const current = await getSitePolicy(db);
  if (current.pinned || current.lock) {
    // A pinned site has a row; a locked one may not, and then there is nothing to remember it in.
    await db.prepare('UPDATE site_policy SET template_kind = ? WHERE id = 1').bind(kind).run();
    return false;
  }
  if (current.kind === kind) {
    await db.prepare('UPDATE site_policy SET template_kind = ? WHERE id = 1').bind(kind).run();
    return false;
  }
  await db
    .prepare(
      `INSERT INTO site_policy (id, kind, changed_at, template_kind) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, changed_at = excluded.changed_at, template_kind = excluded.template_kind`
    )
    .bind(kind, now.toISOString(), kind)
    .run();
  return true;
}

export type PickResult = { ok: true; changed: boolean } | { ok: false; error: string; locked?: boolean };

const LOCKED = 'Left Hand Dev chose this site’s policy wording. Ask them if you want it changed.';

/**
 * The site owner picks a pack. It pins the wording, so a later Home template does not switch it.
 * The date the policy shows moves only when the wording really changes.
 */
export async function pickPolicyKind(db: D1Database, kind: unknown, now = new Date()): Promise<PickResult> {
  if (site().showcase) return { ok: false, error: 'This site’s policy is not picked.' };
  if (!isBusinessKind(kind)) return { ok: false, error: `Pick one of: ${BUSINESS_KINDS.join(', ')}.` };
  const current = await getSitePolicy(db);
  if (current.lock) return { ok: false, error: LOCKED, locked: true };
  const changed = current.kind !== kind;
  // Same wording as now: only pin it. With no row yet the stored date is the placeholder NEVER, so the
  // policy keeps showing its words' own date.
  const at = changed ? now.toISOString() : NEVER;
  await db
    .prepare(
      `INSERT INTO site_policy (id, kind, changed_at, pinned) VALUES (1, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, pinned = 1,
         changed_at = CASE WHEN ? THEN excluded.changed_at ELSE site_policy.changed_at END`
    )
    .bind(kind, at, changed ? 1 : 0)
    .run();
  return { ok: true, changed };
}

/** "Follow my template": the wording goes back to the last published Home template's kind (else the site's starting kind). */
export async function followTemplate(db: D1Database, now = new Date()): Promise<PickResult> {
  if (site().showcase) return { ok: false, error: 'This site’s policy is not picked.' };
  const current = await getSitePolicy(db);
  if (current.lock) return { ok: false, error: LOCKED, locked: true };
  if (!current.pinned) return { ok: true, changed: false };
  const kind = current.templateKind ?? startingKind();
  const changed = current.kind !== kind;
  await db
    .prepare('UPDATE site_policy SET pinned = 0, kind = ?, changed_at = CASE WHEN ? THEN ? ELSE changed_at END WHERE id = 1')
    .bind(kind, changed ? 1 : 0, now.toISOString())
    .run();
  return { ok: true, changed };
}

/**
 * Admin → Policies previews a pack on the public pages (/privacy?pack=food). Only for a signed-in
 * admin; anyone else gets the page as it really is.
 */
export async function previewKind(pack: unknown): Promise<BusinessKind | null> {
  if (!isBusinessKind(pack) || site().showcase) return null;
  const { auth } = await import('@/lib/auth/config');
  const session = await auth();
  return session?.user?.role === 'admin' ? pack : null;
}

export type LockResult = { ok: true; changed: boolean } | { ok: false; error: string };

/**
 * The platform owner locks the site's wording to one pack (kind), or lifts the lock (null). Reached only
 * through the signed call (app/api/publish/policy-lock). The pick and the Home template are left as they were,
 * so lifting the lock goes back to them. The date the policy shows moves when the wording shown really changes.
 * A lock in lib/sites.ts (policyLock) is not touched here: it needs a deploy.
 */
export async function setPolicyLock(db: D1Database, kind: unknown, now = new Date()): Promise<LockResult> {
  if (site().showcase) return { ok: false, error: 'This site’s policy cannot be locked.' };
  if (kind !== null && !isBusinessKind(kind)) return { ok: false, error: `Lock to one of: ${BUSINESS_KINDS.join(', ')}.` };
  const current = await getSitePolicy(db);
  if (current.lockBy === 'code') return { ok: false, error: 'This site’s lock is set in its code (lib/sites.ts policyLock) and is lifted by a deploy.' };
  if (kind === null) {
    if (!current.lock) return { ok: true, changed: false };
    const changed = current.underlying !== current.lock;
    await db
      .prepare('UPDATE site_policy SET locked_kind = NULL, changed_at = CASE WHEN ? THEN ? ELSE changed_at END WHERE id = 1')
      .bind(changed ? 1 : 0, now.toISOString())
      .run();
    return { ok: true, changed };
  }
  const changed = current.kind !== kind;
  await db
    .prepare(
      `INSERT INTO site_policy (id, kind, changed_at, locked_kind) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET locked_kind = excluded.locked_kind,
         changed_at = CASE WHEN ? THEN ? ELSE site_policy.changed_at END`
    )
    .bind(current.underlying, changed ? now.toISOString() : NEVER, kind, changed ? 1 : 0, now.toISOString())
    .run();
  return { ok: true, changed };
}
