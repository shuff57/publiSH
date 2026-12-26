import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanSharedName, SHARED_ID, validateBody } from '@/lib/builder/shared';
import { deleteShared, getShared, livePagesUsing, publishShared, renameShared, saveSharedDraft, type SharedRow } from '@/lib/shared-sections';
import { getPageInfo } from '@/lib/site-pages';
import { pingIndexNow } from '@/lib/indexnow';
import { SECTION_DEFS } from '@/components/site-sections/defs';

export const dynamic = 'force-dynamic';

// One shared section (lib/builder/shared.ts):
//   PUT    { body }  save its draft (the editor's autosave)
//   POST             publish its saved draft: every published page that uses it shows it now
//   PATCH  { name }  rename
//   DELETE           delete; every page that uses it keeps a copy of its own
type Ctx = { params: Promise<{ id: string }> };
const isImageUrl = (u: string) => IMAGE_URL.test(u);

/** The shared section the address names, or the response to send instead. */
async function target(req: Request, ctx: Ctx): Promise<SharedRow | Response> {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = (await ctx.params).id;
  const row = SHARED_ID.test(id) ? await getShared(getD1(), id).catch(() => null) : null;
  return row ?? fail('That shared section is gone. Reload the page.', 404);
}

/** The `body` sent, or the response to send instead. */
async function bodyOf(req: Request): Promise<{ raw: unknown } | Response> {
  const json = await readJson(req);
  if (!json.ok) return json.res;
  return { raw: (json.body as { body?: unknown } | null)?.body };
}

export async function PUT(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if (t instanceof Response) return t;
  const b = await bodyOf(req);
  if (b instanceof Response) return b;
  const v = validateBody(t.type, b.raw, SECTION_DEFS, { strict: false, isImageUrl });
  if (!v.ok) return fail(v.error);
  const r = await saveSharedDraft(getD1(), t.id, v.value);
  return r ? ok(r) : fail('That shared section is gone. Reload the page.', 404);
}

export async function POST(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if (t instanceof Response) return t;
  // Its stored draft goes live (the newest, whichever editor saved it), checked as for a page's Publish.
  const v = validateBody(t.type, t.draft ?? t.published, SECTION_DEFS, { strict: true, isImageUrl });
  if (!v.ok) return fail(`“${t.name}”: ${v.error}`);
  const db = getD1();
  if (!(await publishShared(db, t.id, v.value, t))) return fail('This section changed while publishing. Review it and try again.', 409);
  // Search engines that take IndexNow hear about the live pages it changed, as with a page's Publish.
  try {
    const infos = await Promise.all((await livePagesUsing(db, t.id)).map((k) => getPageInfo(db, k)));
    const paths = infos.filter((i) => i && !i.offline && !i.noindex && i.key !== 'notFound').map((i) => i!.path);
    if (paths.length) await pingIndexNow(db, paths);
  } catch (err) {
    console.error('[shared] IndexNow failed', err);
  }
  return ok({ published: true });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if (t instanceof Response) return t;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const name = cleanSharedName((json.body as { name?: unknown } | null)?.name);
  if (!name) return fail('A shared section needs a name.');
  await renameShared(getD1(), t.id, name);
  return ok({ name });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const t = await target(req, ctx);
  if (t instanceof Response) return t;
  await deleteShared(getD1(), t.id);
  return ok({ deleted: true });
}
