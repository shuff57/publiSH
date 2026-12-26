import { getD1 } from '@/lib/db';
import { fail, guardOwnerWrite, ok, readJson } from '@/lib/admin-api';
import { requirePlatformOwner } from '@/lib/auth/guards';
import { checkSnippet, deleteSnippet, listSnippets, MAX_SNIPPETS, saveSnippet } from '@/lib/html-snippets';
import { snippetIdOk } from '@/lib/snippet-id';

// The site's HTML snippets (lib/html-snippets.ts), for the platform owner only: a site's own admins get 403 here and
// can only place, move and hide the HTML block that shows one.
//   GET                      { snippets: [{ id, name, html, updatedAt }] }
//   PUT { id, name, html }   check and save one (a new short name adds it); it shows on the site's pages straight away
//   DELETE ?id=<short name>  remove one (blocks that name it show nothing)
const NO_TABLE = 'This site’s database has no HTML snippets table yet (migration 0090).';

export async function GET() {
  const guard = await requirePlatformOwner();
  if (!guard.ok) return guard.res;
  try {
    return ok({ snippets: await listSnippets(getD1()) });
  } catch {
    return fail(NO_TABLE, 503);
  }
}

export async function PUT(req: Request) {
  const denied = await guardOwnerWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = checkSnippet(json.body);
  if (!v.ok) return fail(v.error);
  let saved: boolean;
  try {
    saved = await saveSnippet(getD1(), v.value);
  } catch {
    return fail(NO_TABLE, 503);
  }
  if (!saved) return fail(`A site can have at most ${MAX_SNIPPETS} snippets.`);
  return ok({ snippet: v.value });
}

export async function DELETE(req: Request) {
  const denied = await guardOwnerWrite(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get('id');
  if (!snippetIdOk(id)) return fail('Name the snippet to remove.');
  try {
    await deleteSnippet(getD1(), id);
  } catch {
    return fail(NO_TABLE, 503);
  }
  return ok({ id });
}
