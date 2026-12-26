// Whether publiSH's own top menu (components/showcase/PublishChrome.tsx) shows "Makers". Decided by the owner on
// 2026-12-12: the link appears once at least MAKERS_MENU_MIN makers are listed (hosted shops and free cards alike) and
// stays hidden before that, so the menu never leads to a near-empty directory. Every publiSH page shows the menu, so
// the count is kept per Worker isolate for a minute rather than read from the D1 on each view. If it can't be read,
// the link is hidden.
import { getD1 } from './db';
import { MAKERS_MENU_MIN } from './market-crafts';

/** How many listed makers it takes for the menu to show "Makers" (kept in lib/market-crafts.ts, which the sitemap reads too). */
export { MAKERS_MENU_MIN };

const TTL_MS = 60_000;
let cached: { shown: boolean; at: number } | null = null;

export function resetMakersMenuCache() {
  cached = null;
}

export async function makersMenuShown(db: D1Database, now = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < TTL_MS) return cached.shown;
  let shown = false;
  try {
    // The same rows the directory lists (lib/market.ts listedMakers).
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM makers WHERE status = 'listed'`).first<{ n: number }>();
    shown = Number(row?.n ?? 0) >= MAKERS_MENU_MIN;
  } catch (err) {
    console.error('[makers-menu] count failed; hiding the Makers link', err);
  }
  cached = { shown, at: now };
  return shown;
}

/** For the pages: the request's own D1. A missing binding hides the link like any other failure. */
export async function makersLink(): Promise<boolean> {
  let db: D1Database;
  try {
    db = getD1();
  } catch (err) {
    console.error('[makers-menu] no database; hiding the Makers link', err);
    return false;
  }
  return makersMenuShown(db);
}
