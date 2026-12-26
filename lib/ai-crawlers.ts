// Known AI training crawlers. Every hosted site asks them to stay away in its robots.txt (lib/sitemap.ts robotsTxt)
// and turns away the ones that name themselves at its Worker (custom-worker.js), unless the site's owner switched that
// off in Admin → Settings (lib/ai-crawler-setting.ts; on by default, owner 2026-12-13). publiSH's own site lets them
// read its own pages but always keeps them off every /makers page (lib/showcase.ts showcaseRobots and showcaseGate):
// /makers/join promises makers their work isn't training data, whatever any setting says.
// Decided 2026-12-11 with the promise "We don't train AI on your work, and we don't sell or license it to anyone for
// that" (lib/hosting-terms.ts). robots.txt is a request, not a lock, and the Worker can only turn away a crawler that
// says what it is: a scraper that hides behind a browser's name can still copy a public page, so the policies never
// say scraping is impossible.
// Only bots that collect pages for TRAINING AI are here (the owner's choice, 2026-12-11). AI search and answer bots
// (PerplexityBot, OAI-SearchBot, Claude-SearchBot) stay allowed: clients do their own marketing, and being found and
// linked in AI answers helps them. Search engines (Googlebot, Bingbot, Applebot) stay allowed whenever a site is open
// to search; Google-Extended and Applebot-Extended are the separate tokens that only say "don't train on this" (they
// are robots.txt names only and never arrive as a user agent).
// No imports on purpose: lib/showcase.ts answers /robots.txt on the request path, and custom-worker.js checks every
// request with isAiTrainingCrawler.

/** The user-agent tokens of known AI training crawlers. Add new ones here, one per line. */
export const AI_CRAWLERS = [
  'GPTBot', // OpenAI
  'ClaudeBot', // Anthropic
  'anthropic-ai', // Anthropic (older token)
  'Google-Extended', // Google: training token for Gemini, separate from Googlebot search
  'CCBot', // Common Crawl, a dataset many models train on
  'Applebot-Extended', // Apple: training token, separate from Applebot search
  'Bytespider', // ByteDance
  'meta-externalagent', // Meta
  'Amazonbot', // Amazon
  'cohere-ai', // Cohere
  'cohere-training-data-crawler', // Cohere
  'AI2Bot', // Allen Institute for AI
  'PanguBot', // Huawei
  'Diffbot', // Diffbot
  'omgili', // Webz.io
  'Timpibot', // Timpi
] as const;

/**
 * Bots that are never turned away, whatever else matches: search engines and AI search / answer bots. They win over
 * a token and over Cloudflare's own category, so a search crawler is never blocked by mistake.
 */
export const NEVER_BLOCKED = [
  'Googlebot',
  'Google-InspectionTool',
  'Bingbot',
  'Applebot',
  'DuckDuckBot',
  'YandexBot',
  'PerplexityBot',
  'Perplexity-User',
  'OAI-SearchBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'Claude-User',
] as const;

/**
 * A token as a whole word in a user agent, any case: "GPTBot/1.2" matches GPTBot, "NotGPTBotish" does not. `end`: what
 * may not follow it. A never-blocked name must end there too, so "Applebot-Extended" is not "Applebot".
 */
const tokenRe = (tokens: readonly string[], end: string) =>
  new RegExp(`(?<![a-z0-9])(${tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|')})(?![${end}])`, 'i');
const TRAINING = tokenRe(AI_CRAWLERS, 'a-z0-9');
const SAFE = tokenRe(NEVER_BLOCKED, 'a-z0-9-');

/**
 * Whether a request comes from an AI training crawler: its user agent names one of AI_CRAWLERS, or Cloudflare verified
 * it as an "AI Crawler" (request.cf.verifiedBotCategory, where Cloudflare fills it in). The user agent is the check
 * that always works; the category is an extra. A search engine or AI search bot (NEVER_BLOCKED) is never one.
 */
export function isAiTrainingCrawler(userAgent: string | null | undefined, verifiedBotCategory?: unknown): boolean {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 512) : '';
  if (SAFE.test(ua)) return false;
  return verifiedBotCategory === 'AI Crawler' || TRAINING.test(ua);
}

/** The Worker's answer to a crawler it turns away: plain, never cached (the same address serves people too). */
export function aiCrawlerRefusal(): Response {
  return new Response('AI training crawlers are not allowed on this site.\n', {
    status: 403,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** One robots.txt group per AI crawler, each closed to `paths` (the whole site unless told otherwise). */
export function aiCrawlerGroups(paths: readonly string[] = ['/']): string {
  return AI_CRAWLERS.map((ua) => [`User-agent: ${ua}`, ...paths.map((p) => `Disallow: ${p}`)].join('\n')).join('\n\n');
}
