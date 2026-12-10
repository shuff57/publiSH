import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { discardDraft, getPageState, publishDoc, saveDraft } from '@/lib/builder/store';
import { validateDoc } from '@/lib/builder/validate';
import type { PageDoc } from '@/lib/builder/types';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getPageInfo, originalDoc } from '@/lib/site-pages';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { listPolicy } from '@/lib/newsletter-policy';
import { pingIndexNow } from '@/lib/indexnow';
import { checkLook, saveSiteTheme, type SiteTheme } from '@/lib/site-theme';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { setSitePolicyKind } from '@/lib/privacy-policy';

// The page builder's API for one page (Admin → Pages → <page>).
//   GET     the draft, the published page, the original layout and the version list
//   PUT     { doc }  autosave the draft (checked loosely: unfinished fields are fine)
//   POST    { doc }  publish (checked strictly), which also records a version
//   DELETE           throw the draft away
// A custom page's name, address, unpublish and delete are in ./settings.
type Ctx = { params: Promise<{ key: string }> };

const isImageUrl = (u: string) => IMAGE_URL.test(u);

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const db = getD1();
  const info = await getPageInfo(db, (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  const [state, builtIn] = await Promise.all([getPageState(db, info.key), originalDoc(db, info)]);
  return ok({ ...state, builtIn });
}

async function body(req: Request, ctx: Ctx, strict: boolean): Promise<{ ok: false; res: Response } | { ok: true; key: string; doc: PageDoc }> {
  const denied = await guardWrite(req);
  if (denied) return { ok: false, res: denied };
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info) return { ok: false, res: fail('No such page', 404) };
  const json = await readJson(req);
  if (!json.ok) return { ok: false, res: json.res };
  const v = validateDoc((json.body as { doc?: unknown } | null)?.doc, SECTION_DEFS, { strict, isImageUrl, kind: info.kind, look: checkLook, policy: isBusinessKind });
  if (!v.ok) return { ok: false, res: fail(v.error) };
  return { ok: true, key: info.key, doc: v.value };
}

export async function PUT(req: Request, ctx: Ctx) {
  const b = await body(req, ctx, false);
  if (!b.ok) return b.res;
  await saveDraft(getD1(), b.key, b.doc);
  return ok({ saved: true });
}

export async function POST(req: Request, ctx: Ctx) {
  const b = await body(req, ctx, true);
  if (!b.ok) return b.res;
  // A template's look goes live with the page: it becomes the site style, and the published page
  // itself keeps no look (later edits to other pages never change the style back). Its kind of
  // business goes the same way, but only from Home: the site's privacy policy switches to that kind's
  // wording (lib/privacy-kinds.ts). A template loaded on any other page changes nothing.
  const { look, policy, ...doc } = b.doc;
  if (look) await saveSiteTheme(getD1(), look as unknown as SiteTheme);
  await publishDoc(getD1(), b.key, doc);
  if (b.key === 'home' && isBusinessKind(policy)) {
    await setSitePolicyKind(getD1(), policy).catch((err) => console.error('[privacy] policy kind not switched', err));
  }
  // An email sign-up going live (or the last one going) changes the privacy policy from today.
  await listPolicy(getD1());
  // Search engines that take IndexNow (Bing) hear about the page now, once the site is live.
  const info = await getPageInfo(getD1(), b.key);
  // The not-found page has no address of its own for search engines.
  if (info && !info.offline && info.key !== 'notFound') await pingIndexNow(getD1(), [info.path]);
  const state = await getPageState(getD1(), b.key);
  return ok({ publishedAt: state.publishedAt, versions: state.versions });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  await discardDraft(getD1(), info.key);
  return ok({ discarded: true });
}
