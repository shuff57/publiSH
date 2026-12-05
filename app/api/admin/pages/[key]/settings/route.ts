import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { deleteCustomPage, setCustomPageMeta, setPageShare, slugTaken, unpublishCustomPage } from '@/lib/builder/store';
import { validatePageSettings, validatePageShare } from '@/lib/page-settings';
import { relinkMenus, setHeaderLink } from '@/lib/site-menus';
import { getPageInfo, type PageInfo } from '@/lib/site-pages';

// A page's own settings:
//   PATCH  { title, slug, description, shareImage, inHeader? }  a custom page: rename, move to a new
//          address (menus follow), search text, share picture, and in or out of the header menu. The main built-in pages (SHAREABLE_PAGES)
//          take { description, shareImage } only.
//   POST   { action: 'unpublish' }       take it off the site (it is kept as a draft, out of the menus)
//   DELETE                               delete it, with its history (and out of the menus)
type Ctx = { params: Promise<{ key: string }> };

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
    await setPageShare(getD1(), info.key, v.value);
    return ok({ ...v.value, title: info.name, path: info.path });
  }
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validatePageSettings(json.body);
  if (!v.ok) return fail(v.error);
  const db = getD1();
  if (await slugTaken(db, v.value.slug, p.info.key)) return fail(`Another page already uses /${v.value.slug}. Pick another address.`, 409);
  await setCustomPageMeta(db, p.info.key, v.value);
  const path = `/${v.value.slug}`;
  if (path !== p.info.path) await relinkMenus(db, p.info.path, path);
  // Show in the header menu: only for a page that is on the site.
  const inHeader = (json.body as { inHeader?: unknown } | null)?.inHeader;
  if (typeof inHeader === 'boolean') {
    if (inHeader && p.info.offline) return fail('Publish the page before putting it in the header menu.');
    const problem = await setHeaderLink(db, path, v.value.title, inHeader);
    if (problem) return fail(problem, 409);
  }
  return ok({ ...v.value, path });
}

export async function POST(req: Request, ctx: Ctx) {
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  if ((json.body as { action?: unknown } | null)?.action !== 'unpublish') return fail('Unknown action');
  await unpublishCustomPage(getD1(), p.info.key);
  await relinkMenus(getD1(), p.info.path, null);
  return ok({ unpublished: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const p = await customPage(req, ctx);
  if (!p.ok) return p.res;
  await deleteCustomPage(getD1(), p.info.key);
  await relinkMenus(getD1(), p.info.path, null);
  return ok({ deleted: true });
}
