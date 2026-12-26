import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { cancelSchedule, scheduleDoc } from '@/lib/builder/store';
import { validateDoc } from '@/lib/builder/validate';
import { keepLostLinks } from '@/lib/shared-sections';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { checkLook } from '@/lib/site-theme';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { getSitePolicy } from '@/lib/privacy-policy';
import { getPageInfo } from '@/lib/site-pages';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { getRunningTest } from '@/lib/try-tests';

// Scheduled publish (the editor's Schedule button):
//   PUT    { doc, at }  check the page as strictly as Publish, and make it go live at `at` (ISO time)
//   DELETE             cancel the schedule
// The scheduled copy goes live the first time the page is read after `at` (lib/builder/store.ts).
type Ctx = { params: Promise<{ key: string }> };

const MAX_AHEAD_MS = 366 * 24 * 3600 * 1000;

export async function PUT(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const db = getD1();
  const info = await getPageInfo(db, (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  // A scheduled copy goes live with no check of its own (lib/builder/store.ts publishIfDue), so a page with a try-it test
  // (lib/try-tests.ts) can't have one until the test ends.
  if (await getRunningTest(db, info.key)) return fail('This page has a test running. Stop the test before scheduling it (Try it panel).', 409);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body ?? {}) as { doc?: unknown; at?: unknown };
  const when = typeof body.at === 'string' ? Date.parse(body.at) : NaN;
  if (!Number.isFinite(when)) return fail('Pick a date and time.');
  const now = Date.now();
  if (when < now + 60_000) return fail('Pick a time at least a minute from now, or use Publish.');
  if (when > now + MAX_AHEAD_MS) return fail('Pick a time within the next year.');
  const opts = { strict: true, isImageUrl: (u: string) => IMAGE_URL.test(u), kind: info.kind, look: checkLook };
  const first = validateDoc(body.doc, SECTION_DEFS, opts);
  if (!first.ok) return fail(first.error);
  // A link to a shared section deleted meanwhile keeps its words as the page's own (lib/shared-sections.ts).
  const v = await keepLostLinks(db, body.doc, first.value, (r) => validateDoc(r, SECTION_DEFS, opts));
  if (!v.ok) return fail(v.error);
  if (v.value.look) return fail('This draft also changes the site style. Publish it now, or choose Keep the current style, to schedule it.');
  if ((body.doc as { logo?: unknown } | null)?.logo !== undefined) return fail('This draft also changes your logo. Publish it now, or put the logo back as it was, to schedule it.');
  // A Home template of another kind of business also switches the policy wording (or, once a pack is picked
  // or locked, is remembered as the template's kind), which only Publish does.
  const kind = (body.doc as { policy?: unknown } | null)?.policy;
  if (info.key === 'home' && isBusinessKind(kind)) {
    const policy = await getSitePolicy(db);
    if (kind !== (policy.pinned || policy.lock ? policy.templateKind ?? policy.kind : policy.kind)) {
      return fail(
        policy.pinned || policy.lock
          ? 'This template is for another kind of business than your last published Home page. Publish it now instead of scheduling it.'
          : 'This template also changes your policy pages’ wording. Publish it now instead of scheduling it.'
      );
    }
  }
  const at = new Date(when).toISOString();
  await scheduleDoc(db, info.key, v.value, at);
  return ok({ scheduledAt: at });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const info = await getPageInfo(getD1(), (await ctx.params).key);
  if (!info) return fail('No such page', 404);
  await cancelSchedule(getD1(), info.key);
  return ok({ cancelled: true });
}
