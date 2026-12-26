import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { createCustomPage, listCustomPages, slugTaken } from '@/lib/builder/store';
import { validatePageSettings } from '@/lib/page-settings';
import { isStarterKey, starterDoc, type StarterSite } from '@/components/site-sections/defaults';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import { shopWords } from '@/lib/shop-words';
import { getSocialLinks, socialList } from '@/lib/social-links';

const MAX_CUSTOM_PAGES = 30;

/** Where the Links starter's buttons go on this site (components/site-sections/defaults.ts). */
async function linksFor(db: D1Database): Promise<StarterSite> {
  const s = site();
  const words = shopWords(s);
  const social = socialList((await getSocialLinks(db).catch(() => ({ links: {} }))).links)[0]?.url ?? null;
  return {
    shop: s.businessKind === 'shops' || s.businessKind === 'food' || s.orderBy ? { label: words.current, href: words.backHref } : null,
    book: s.classes ? { label: 'Book a class', href: '/classes' } : { label: 'Contact us', href: '/custom#form' },
    social,
  };
}

// POST /api/admin/pages { title, slug?, description?, starter? }: a new page (Admin → Pages → New page).
// It starts as a draft from the chosen starting layout, with the page name as its heading; visitors see it once it is published.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePageSettings(json.body, { showcase: !!site().showcase, drop: isDropStore(site()) });
  if (!v.ok) return fail(v.error);
  const db = getD1();
  if ((await listCustomPages(db)).length >= MAX_CUSTOM_PAGES) return fail(`The shop can have up to ${MAX_CUSTOM_PAGES} pages of your own. Delete one first.`);
  if (await slugTaken(db, v.value.slug)) return fail(`Another page already uses /${v.value.slug}. Pick another address.`, 409);
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const key = 'c-' + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  const raw = (json.body as { starter?: unknown } | null)?.starter;
  const starter = isStarterKey(raw) ? raw : 'blank';
  await createCustomPage(db, key, { ...v.value, starter }, starterDoc(v.value.title, starter, starter === 'links' ? await linksFor(db) : undefined));
  return ok({ key, path: `/${v.value.slug}` });
}
