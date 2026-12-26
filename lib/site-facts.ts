// Site facts from this site's database (lib/builder/facts.ts): the business name from the site's own
// config, phone, email, address and opening hours from the saved answers (site_profile, the same ones
// Get started fills), and the owner's own facts. Server only.
import { cache } from 'react';
import { factOptions, factsUsed, factValues, hoursLines, mayUseFacts, type FactOption, type FactValues, type OwnFact } from './builder/facts';
import type { PageDoc } from './builder/types';
import { IMAGE_URL } from './catalog-validate';
import { site } from './site';
import { getProfile } from './site-profile';
import { getSiteCss } from './site-theme';
import { hoursWords } from './visit';
import { sharedRows } from './shared-sections';
import { shopWords } from './shop-words';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { isPageKey, pageInfo } from '@/components/site-sections/defaults';

const ownImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

export interface SiteFacts {
  values: FactValues;
  own: OwnFact[];
  /** For the editor's Insert menu. */
  options: FactOption[];
}

/** Read once per request. A failed read gives empty facts (getProfile logs it). */
export const siteFacts = cache(async function siteFacts(db: D1Database): Promise<SiteFacts> {
  const [{ profile: p }, css] = await Promise.all([getProfile(db, ownImage), getSiteCss(db).catch(() => '')]);
  // Times read the same everywhere; a site with its own CSS keeps its words as typed.
  const hours = css ? p.hours : p.hours.map((h) => ({ ...h, time: hoursWords(h.time) }));
  const values = factValues({ name: site().name, phone: p.phone, email: p.email, address: p.address, hours: hoursLines(hours) }, p.facts);
  return { values, own: p.facts, options: factOptions(values, p.facts) };
});

/**
 * Where each fact is used: page names by fact key, from every page's published words, a draft and a
 * scheduled version. The Site facts card warns before a used fact is removed or emptied.
 */
export async function factUsage(db: D1Database): Promise<Record<string, string[]>> {
  // A Map: a fact key can be any word, "constructor" too.
  const used = new Map<string, string[]>();
  const add = (k: string, name: string) => used.set(k, [...(used.get(k) ?? []), name]);
  const out = () => Object.fromEntries(used);
  let rows: { key: string; title: string | null; draft: string | null; published: string | null; scheduled: string | null }[] = [];
  try {
    rows = (await db.prepare('SELECT key, title, draft, published, scheduled FROM site_pages').all<(typeof rows)[number]>()).results ?? [];
  } catch (err) {
    console.error('[facts] usage read failed', err);
    return out();
  }
  const words = shopWords(site());
  for (const r of rows) {
    const name = r.title || (isPageKey(r.key) ? pageInfo(r.key, words).name : r.key);
    const keys = new Set<string>();
    for (const json of [r.published, r.draft, r.scheduled]) {
      if (!json || !mayUseFacts(json)) continue;
      try {
        for (const k of factsUsed(JSON.parse(json) as PageDoc, SECTION_DEFS).keys()) keys.add(k);
      } catch {
        // A page that can't be read is left out of the list.
      }
    }
    for (const k of keys) add(k, name);
  }
  // Facts in shared sections' words (lib/builder/shared.ts), which pages hold only a link to.
  for (const r of (await sharedRows(db).catch(() => ({ rows: [] as Awaited<ReturnType<typeof sharedRows>>['rows'] }))).rows) {
    const keys = new Set<string>();
    for (const body of [r.published, r.draft]) {
      if (!body) continue;
      for (const k of factsUsed({ version: 1, sections: [{ id: 'x', type: r.type, ...body }] }, SECTION_DEFS).keys()) keys.add(k);
    }
    for (const k of keys) add(k, `Shared: ${r.name}`);
  }
  return out();
}
