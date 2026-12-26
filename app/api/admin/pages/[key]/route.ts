import { keepLostLinks, sharedForEditor } from '@/lib/shared-sections';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { discardDraftIfCurrent, getPageState, publishDocIfCurrent, saveDraftIfCurrent } from '@/lib/builder/store';
import { validateDoc } from '@/lib/builder/validate';
import type { PageDoc } from '@/lib/builder/types';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getPageInfo, originalDoc } from '@/lib/site-pages';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { listPolicy } from '@/lib/newsletter-policy';
import { pingIndexNow } from '@/lib/indexnow';
import { checkLook, resetThemeCache } from '@/lib/site-theme';
import { checkLogo, getEditableMenus, resetMenusCache } from '@/lib/site-menus';
import { LOGO_CHANGED, logoIsOld } from '@/lib/builder/logo';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { setSitePolicyKind } from '@/lib/privacy-policy';
import { getRunningTest, testedSectionChanged } from '@/lib/try-tests';

// The page builder's API for one page (Admin → Pages → <page>).
//   GET     the draft, the published page, the original layout and the version list
//   PUT     { doc }  autosave the draft (checked loosely: unfinished fields are fine)
//   POST    { doc }  publish (checked strictly), which also records a version
//   DELETE           throw the draft away
// A custom page's name, address, unpublish and delete are in ./settings.
type Ctx = { params: Promise<{ key: string }> };

const isImageUrl = (u: string) => IMAGE_URL.test(u);
const conflict = () => fail('This page changed in another tab. Your edits are still here. Copy anything you need, then reload to see the latest page.', 409);
const isRevision = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length > 0 && v.length <= 80);

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const db = getD1();
  const info = await getPageInfo(db, (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  const [state, builtIn] = await Promise.all([getPageState(db, info.key), originalDoc(db, info)]);
  // The editor shows each shared section's draft (lib/shared-sections.ts).
  const [draft, published, scheduled] = await Promise.all([sharedForEditor(db, state.draft), sharedForEditor(db, state.published), sharedForEditor(db, state.scheduled)]);
  return ok({ ...state, draft, published, scheduled, builtIn });
}

async function body(req: Request, ctx: Ctx, strict: boolean): Promise<{ ok: false; res: Response } | { ok: true; key: string; doc: PageDoc; revision: string | null; draftLook?: PageDoc['look'] }> {
  const denied = await guardWrite(req);
  if (denied) return { ok: false, res: denied };
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info) return { ok: false, res: fail('No such page', 404) };
  const json = await readJson(req);
  if (!json.ok) return { ok: false, res: json.res };
  const payload = json.body as { doc?: unknown; draftLook?: unknown; revision?: unknown } | null;
  const raw = payload?.doc;
  const opts = { strict, isImageUrl, kind: info.kind, look: checkLook, logo: checkLogo, policy: isBusinessKind };
  const first = validateDoc(raw, SECTION_DEFS, opts);
  if (!first.ok) return { ok: false, res: fail(first.error) };
  // A link to a shared section deleted meanwhile keeps its words as the page's own (lib/shared-sections.ts).
  const v = await keepLostLinks(getD1(), raw, first.value, (r) => validateDoc(r, SECTION_DEFS, opts));
  if (!v.ok) return { ok: false, res: fail(v.error) };
  if (payload?.draftLook !== undefined) {
    if (!strict || info.key !== 'home' || v.value.look || v.value.policy) {
      return { ok: false, res: fail('Only a Home page update can keep a separate site style in draft.') };
    }
    const style = checkLook(payload.draftLook);
    if (!style.ok) return { ok: false, res: fail(style.error) };
    if (!isRevision(payload.revision)) return { ok: false, res: conflict() };
    return { ok: true, key: info.key, doc: v.value, revision: payload.revision, draftLook: style.value };
  }
  if (!isRevision(payload?.revision)) return { ok: false, res: conflict() };
  return { ok: true, key: info.key, doc: v.value, revision: payload.revision };
}

export async function PUT(req: Request, ctx: Ctx) {
  const b = await body(req, ctx, false);
  if (!b.ok) return b.res;
  const revision = await saveDraftIfCurrent(getD1(), b.key, b.doc, b.revision);
  return revision ? ok({ saved: true, revision }) : conflict();
}

export async function POST(req: Request, ctx: Ctx) {
  const b = await body(req, ctx, true);
  if (!b.ok) return b.res;
  // A template's look goes live with the page: it becomes the site style, and the published page
  // itself keeps no look (later edits to other pages never change the style back). Its kind of
  // business goes the same way, but only from Home: the site's privacy policy switches to that kind's
  // wording (lib/privacy-kinds.ts). A template loaded on any other page changes nothing.
  // A new logo goes the same way, to the top of every page.
  const { look, logo, logoFrom: _from, policy, ...doc } = b.doc;
  void _from;
  // A try-it test on the page (lib/try-tests.ts): its section stays as it was until the test ends.
  const test = await getRunningTest(getD1(), b.key);
  const blocked = test ? testedSectionChanged(doc, test, SECTION_DEFS) : null;
  if (blocked) return fail(blocked, 409);
  // Two pages or two tabs, each with a new logo: the one already on the site was chosen last. The editor drops the older one when it opens, and
  // after this answer knows the newer one, so that trying again is a choice.
  const live = logo === undefined ? null : (await getEditableMenus(getD1())).headerInfo?.logo ?? null;
  if (logoIsOld(b.doc, live)) {
    const error = live && !logo ? 'The logo on your site was changed after you took it off here. Try again to show your business name instead, or open Logo to go back to the one on your site.'
      : live ? 'The logo on your site was changed after you picked this one. Try again to use yours, or open Logo to go back to the one on your site.'
      : 'The logo was taken off your site after you picked this one. Try again to put yours on every page.';
    return Response.json({ success: false, error, code: LOGO_CHANGED }, { status: 400 });
  }
  const revision = await publishDocIfCurrent(getD1(), b.key, doc, b.revision, b.draftLook, look, logo);
  if (!revision) return conflict();
  if (look) resetThemeCache();
  if (logo !== undefined) resetMenusCache();
  if (b.key === 'home' && isBusinessKind(policy)) {
    await setSitePolicyKind(getD1(), policy).catch((err) => console.error('[privacy] policy kind not switched', err));
  }
  // An email sign-up going live (or the last one going) changes the privacy policy from today.
  await listPolicy(getD1());
  // Search engines that take IndexNow (Bing) hear about the page now, once the site is live.
  const info = await getPageInfo(getD1(), b.key);
  // The not-found page has no address of its own for search engines; a page hidden from search is not announced.
  if (info && !info.offline && !info.noindex && info.key !== 'notFound') await pingIndexNow(getD1(), [info.path]);
  const state = await getPageState(getD1(), b.key);
  return ok({ publishedAt: state.publishedAt, versions: state.versions, revision });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const revision = (json.body as { revision?: unknown } | null)?.revision;
  if (!isRevision(revision)) return conflict();
  const result = await discardDraftIfCurrent(getD1(), info.key, revision);
  return result.ok ? ok({ discarded: true, revision: result.revision }) : conflict();
}
