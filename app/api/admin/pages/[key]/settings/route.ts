import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { getRunningTest, moveTestPath } from '@/lib/try-tests';
import { deleteCustomPage, NoindexNotReady, SearchTitleNotReady, searchTitleReady, setCustomPageMeta, setPageShare, setSearchTitle, setShareText, ShareTextNotReady, shareTextReady, slugTaken, unpublishCustomPage } from '@/lib/builder/store';
import type { PageShare } from '@/lib/page-settings';
import { validatePageSettings, validatePageShare } from '@/lib/page-settings';
import { relinkMenus, setHeaderLink } from '@/lib/site-menus';
import { getPageInfo, type PageInfo } from '@/lib/site-pages';
import { missingTable, pageGone, recordMove, type RedirectTarget } from '@/lib/redirects';
import { readTarget } from '@/lib/redirect-targets';
import { pingIndexNow } from '@/lib/indexnow';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';

// A page's own settings:
//   PATCH  { title, slug, description, shareImage, noindex?, searchTitle?, shareTitle?, shareDescription?, inHeader? }  a custom page: rename, move to a new
//          address (menus follow, and the old address sends visitors on: lib/redirects.ts), search text, share
//          picture, hide from search (noindex + out of the sitemap; migration 0100), and in or out of the header
//          menu. The main built-in pages (SHAREABLE_PAGES) take { description, shareImage, noindex?, searchTitle?, shareTitle?,
//          shareDescription? } only.
//          searchTitle: the page's whole title in results and shares (migration 0114); '' clears it, left out keeps it.
//          shareTitle, shareDescription: what a link preview shows instead (migration 0117); the same rules.
//   POST   { action: 'unpublish', sendTo? }  take it off the site (it is kept as a draft, out of the menus)
//   DELETE { sendTo? }                       delete it, with its history (and out of the menus)
//   sendTo: where visitors to its address go from now on ("/", "/maker", another own page's address);
//   left out or empty, they see "Page not found". Checked against the site's pages (lib/redirect-targets.ts).
type Ctx = { params: Promise<{ key: string }> };

/**
 * Setting a search title (migration 0114) or share text (migration 0117) before its migration reached this site's database:
 * why, so the save is refused before anything is written. Clearing one, or leaving it out, needs no column.
 */
async function columnsMissing(db: D1Database, v: PageShare): Promise<string | null> {
  if (v.searchTitle && !(await searchTitleReady(db))) return new SearchTitleNotReady().message;
  if ((v.shareTitle || v.shareDescription) && !(await shareTextReady(db))) return new ShareTextNotReady().message;
  return null;
}

/** The search title and share text, each only when sent. The page's row exists (its other settings saved first). */
async function setOwnTitles(db: D1Database, key: string, v: PageShare): Promise<void> {
  if (v.searchTitle !== undefined) await setSearchTitle(db, key, v.searchTitle);
  if (v.shareTitle !== undefined || v.shareDescription !== undefined) await setShareText(db, key, { title: v.shareTitle, description: v.shareDescription });
}

/** What is saved now for the parts a save may leave out: sent, or as they were. */
function savedTitles(v: PageShare, info: PageInfo) {
  return {
    noindex: v.noindex ?? info.noindex,
    searchTitle: v.searchTitle ?? info.searchTitle,
    shareTitle: v.shareTitle ?? info.shareTitle,
    shareDescription: v.shareDescription ?? info.shareDescription,
  };
}

async function customPage(req: Request, ctx: Ctx): Promise<{ ok: false; res: Response } | { ok: true; info: PageInfo }> {
  const denied = await guardWrite(req);
  if (denied) return { ok: false, res: denied };
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info?.custom) return { ok: false, res: fail('No such page', 404) };
  return { ok: true, info };
}

export async function PATCH(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (info && !info.custom && info.shareable) {
    const json = await readJson(req);
    if (!json.ok) return json.res;
    const v = validatePageShare(json.body);
    if (!v.ok) return fail(v.error);
    const db = getD1();
    const notReady = await columnsMissing(db, v.value);
    if (notReady) return fail(notReady, 409);
    try {
      await setPageShare(db, info.key, v.value);
      await setOwnTitles(db, info.key, v.value);
    } catch (err) {
      if (err instanceof NoindexNotReady || err instanceof SearchTitleNotReady || err instanceof ShareTextNotReady) return fail(err.message, 409);
      throw err;
    }
    return ok({ ...v.value, ...savedTitles(v.value, info), title: info.name, path: info.path });
  }
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePageSettings(json.body, { showcase: !!site().showcase, drop: isDropStore(site()) });
  if (!v.ok) return fail(v.error);
  const db = getD1();
  const notReady = await columnsMissing(db, v.value);
  if (notReady) return fail(notReady, 409);
  if (await slugTaken(db, v.value.slug, p.info.key)) return fail(`Another page already uses /${v.value.slug}. Pick another address.`, 409);
  try {
    await setCustomPageMeta(db, p.info.key, v.value);
    await setOwnTitles(db, p.info.key, v.value);
  } catch (err) {
    if (err instanceof NoindexNotReady || err instanceof SearchTitleNotReady || err instanceof ShareTextNotReady) return fail(err.message, 409);
    throw err;
  }
  const path = `/${v.value.slug}`;
  if (path !== p.info.path) {
    await relinkMenus(db, p.info.path, path);
    // A try-it test on the page follows it to its new address (lib/try-tests.ts).
    await moveTestPath(db, p.info.key, path);
    // The old address keeps working; search engines hear about both at once (live production only), unless
    // the page is hidden from search.
    const kept = await recordMove(db, p.info.key, p.info.path.slice(1), v.value.slug);
    if (kept && !p.info.offline && !(v.value.noindex ?? p.info.noindex)) await pingIndexNow(db, [p.info.path, path]).catch(() => false);
  }
  // Show in the header menu: only for a page that is on the site.
  const inHeader = (json.body as { inHeader?: unknown } | null)?.inHeader;
  if (typeof inHeader === 'boolean') {
    if (inHeader && p.info.offline) return fail('Publish the page before putting it in the header menu.');
    const problem = await setHeaderLink(db, path, v.value.title, inHeader);
    if (problem) return fail(problem, 409);
  }
  return ok({ ...v.value, ...savedTitles(v.value, p.info), path });
}

/** Where the page's visitors go from now on (lib/redirects.ts pageGone); a response only when that can't be saved yet. */
async function gone(db: D1Database, info: PageInfo, kind: 'delete' | 'unpublish', to: RedirectTarget | null, chosen: boolean): Promise<Response | null> {
  try {
    await pageGone(db, info.key, info.path.slice(1), kind, to, chosen);
    return null;
  } catch (err) {
    if (!missingTable(err)) throw err;
    return fail('Sending visitors to another page needs a site update first. Pick “See Page not found” for now.', 409);
  }
}

/** A page with a try-it test (lib/try-tests.ts) stays on the site until the owner ends the test. */
const TESTING = 'This page has a test running. Stop the test first (Try it panel in the editor).';

export async function POST(req: Request, ctx: Ctx) {
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = json.body as { action?: unknown; sendTo?: unknown } | null;
  if (body?.action !== 'unpublish') return fail('Unknown action');
  const db = getD1();
  if (await getRunningTest(db, p.info.key)) return fail(TESTING, 409);
  const t = await readTarget(db, body.sendTo, p.info.key);
  if (!t.ok) return fail(t.error);
  const notReady = await gone(db, p.info, 'unpublish', t.to, body.sendTo !== undefined);
  if (notReady) return notReady;
  await unpublishCustomPage(db, p.info.key);
  await relinkMenus(getD1(), p.info.path, null);
  return ok({ unpublished: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  // The body is optional: no body (or no sendTo) means its address shows "Page not found".
  const text = await req.text().catch(() => '');
  let sendTo: unknown;
  try {
    sendTo = text ? (JSON.parse(text) as { sendTo?: unknown } | null)?.sendTo : undefined;
  } catch {
    return fail('Invalid JSON');
  }
  const db = getD1();
  if (await getRunningTest(db, p.info.key)) return fail(TESTING, 409);
  const t = await readTarget(db, sendTo, p.info.key);
  if (!t.ok) return fail(t.error);
  const notReady = await gone(db, p.info, 'delete', t.to, sendTo !== undefined);
  if (notReady) return notReady;
  await deleteCustomPage(db, p.info.key);
  await relinkMenus(getD1(), p.info.path, null);
  return ok({ deleted: true });
}
