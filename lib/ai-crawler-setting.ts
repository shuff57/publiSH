// Admin → Settings: "Keep AI training crawlers away" (owner, 2026-12-13). On unless the site's owner turns it off.
// On: robots.txt asks every AI training crawler to stay away (lib/sitemap.ts robotsTxt) and the Worker answers the ones
// that name themselves with a plain 403 (custom-worker.js, lib/ai-crawlers.ts). Off: neither. Search engines and AI
// search / answer bots are never touched, either way. publiSH's own site never reads it (lib/showcase.ts).
//
// Stored as one row of site_menus (key 'ai_crawlers', data { keepAway }), so no migration is needed and the site
// export already carries it. No row means on. The data never has an `items` key: lib/site-menus.ts relinkMenus
// rewrites any site_menus row that has one.
//
// The Worker reads this only for a request that looks like an AI training crawler, so a person's visit costs no read,
// and keeps it per isolate for a minute.

export interface AiCrawlerSetting {
  /** Ask AI training crawlers to stay away and turn away the ones that name themselves. */
  keepAway: boolean;
}

export const AI_CRAWLERS_KEY = 'ai_crawlers';
export const AI_CRAWLERS_DEFAULT: AiCrawlerSetting = { keepAway: true };
export const TTL_MS = 60_000;

export function validateAiCrawlerSetting(body: unknown): { ok: true; value: AiCrawlerSetting } | { ok: false; error: string } {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof o.keepAway !== 'boolean') return { ok: false, error: 'Turn the switch on or off, then save.' };
  return { ok: true, value: { keepAway: o.keepAway } };
}

let cached: { setting: AiCrawlerSetting; at: number } | null = null;

export function resetAiCrawlerCache() {
  cached = null;
}

/**
 * The site's switch. Cached per isolate for a minute. No row, or a row that doesn't read, is on. A database error keeps
 * what the isolate had, or on.
 */
export async function getAiCrawlerSetting(db: D1Database, now = Date.now()): Promise<AiCrawlerSetting> {
  if (cached && now - cached.at < TTL_MS) return cached.setting;
  let setting = AI_CRAWLERS_DEFAULT;
  try {
    const row = await db.prepare('SELECT data FROM site_menus WHERE key = ?').bind(AI_CRAWLERS_KEY).first<{ data: string }>();
    if (row?.data) {
      const v = validateAiCrawlerSetting(JSON.parse(row.data));
      if (v.ok) setting = v.value;
    }
  } catch (err) {
    console.error('[ai-crawlers] read failed; keeping them away', (err as Error)?.name ?? 'error');
    setting = cached?.setting ?? AI_CRAWLERS_DEFAULT;
  }
  cached = { setting, at: now };
  return setting;
}

/** Whether this site keeps AI training crawlers away now. */
export async function keepAiCrawlersAway(db: D1Database, now = Date.now()): Promise<boolean> {
  return (await getAiCrawlerSetting(db, now)).keepAway;
}

export async function saveAiCrawlerSetting(db: D1Database, s: AiCrawlerSetting): Promise<void> {
  await db
    .prepare(`INSERT INTO site_menus (key, data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
    .bind(AI_CRAWLERS_KEY, JSON.stringify({ keepAway: s.keepAway }))
    .run();
  resetAiCrawlerCache();
}
