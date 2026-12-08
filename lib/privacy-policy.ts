// Which privacy policy this site shows (wording: lib/privacy-kinds.ts). publiSH's own site always has
// its own; any other site has the kind of its last published Home template (table site_policy,
// migration 0057), else its lib/sites.ts businessKind.
import { isBusinessKind, type BusinessKind } from './privacy-kinds';
import { site } from './site';

export interface SitePolicy {
  kind: BusinessKind;
  /** When a published template switched it (ISO); null while it is the site's starting kind. */
  switchedAt: string | null;
}

/** The site's starting kind. publiSH's own site has no business kind ('platform'). */
function startingKind(): BusinessKind {
  const k = site().businessKind;
  return isBusinessKind(k) ? k : 'shops';
}

export async function getSitePolicy(db: D1Database): Promise<SitePolicy> {
  try {
    const row = await db.prepare('SELECT kind, changed_at FROM site_policy WHERE id = 1').first<{ kind: string; changed_at: string }>();
    if (row && isBusinessKind(row.kind)) return { kind: row.kind, switchedAt: row.changed_at };
  } catch (err) {
    // Before migration 0057 (or a bare `next dev`): the starting kind is still a true policy.
    console.error('[privacy] policy kind read failed; using the starting kind', err);
  }
  return { kind: startingKind(), switchedAt: null };
}

/**
 * A Home page published from a template of `kind`. Nothing changes (not even the date) when the site
 * already has that kind. Never on publiSH's own site. Returns whether it switched.
 */
export async function setSitePolicyKind(db: D1Database, kind: BusinessKind, now = new Date()): Promise<boolean> {
  if (site().showcase || !isBusinessKind(kind)) return false;
  const current = await getSitePolicy(db);
  if (current.kind === kind) return false;
  await db
    .prepare(
      `INSERT INTO site_policy (id, kind, changed_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, changed_at = excluded.changed_at`
    )
    .bind(kind, now.toISOString())
    .run();
  return true;
}
