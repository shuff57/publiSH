import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { checkBlocks, isPolicyPage, type PolicyPage } from '@/lib/policy-blocks';
import { createPolicyDoc, discardPolicyDoc, getPolicyDoc, getPolicyVersion, savePolicyDoc } from '@/lib/policy-docs';
import { hasPolicyPage, readyMadeBlocks, tokenValues } from '@/lib/policy-ready-made';
import { getSitePolicy } from '@/lib/privacy-policy';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ page: string }> };

// Admin → Policies → one page (docs/policy-picker-design.md, slice 2): the owner's own copy of a policy.
//   POST   { action: 'copy' }            make my own copy of the ready-made page
//   POST   { action: 'restore', id }     put a saved version back
//   PUT    { blocks }                    save the copy (checked: lib/policy-blocks.ts checkBlocks)
//   DELETE                               back to the ready-made page (the copy's versions stay)
// A site whose wording Left Hand Dev locked (lib/sites.ts policyLock, or the owner board's Lock button) cannot make or change a copy, only go back.

const LOCKED = 'Left Hand Dev chose this site’s policy wording, so it cannot be copied or edited here. Ask them if you want your own.';

async function gate(req: Request, ctx: Ctx): Promise<{ ok: false; res: Response } | { ok: true; page: PolicyPage }> {
  const denied = await guardWrite(req);
  if (denied) return { ok: false, res: denied };
  if (site().showcase) return { ok: false, res: fail('Not found', 404) };
  const page = (await ctx.params).page;
  if (!isPolicyPage(page) || !hasPolicyPage(page)) return { ok: false, res: fail('No such policy page', 404) };
  return { ok: true, page };
}

export async function POST(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx);
  if (!g.ok) return g.res;
  if ((await getSitePolicy(getD1())).lock) return fail(LOCKED, 403);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { action?: unknown; id?: unknown };
  const db = getD1();
  if (b.action === 'copy') {
    const ready = await readyMadeBlocks(db, g.page);
    if (!(await createPolicyDoc(db, g.page, ready))) return fail('You already have your own copy of this page.', 409);
    return ok({ copied: true });
  }
  if (b.action === 'restore') {
    if (!(await getPolicyDoc(db, g.page))) return fail('There is no copy to restore into. Make your own copy first.', 409);
    const id = Number(b.id);
    const blocks = Number.isInteger(id) && id > 0 ? await getPolicyVersion(db, g.page, id) : null;
    if (!blocks) return fail('That saved version is gone.', 404);
    const checked = checkBlocks(blocks, g.page, await tokenValues(db));
    if (!checked.ok) return fail(`That version can no longer be restored: ${checked.error}`);
    await savePolicyDoc(db, g.page, checked.blocks, 'Restored an earlier version');
    return ok({ restored: true });
  }
  return fail('Make a copy, or restore a version.');
}

export async function PUT(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx);
  if (!g.ok) return g.res;
  if ((await getSitePolicy(getD1())).lock) return fail(LOCKED, 403);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  const checked = checkBlocks((json.body as { blocks?: unknown } | null)?.blocks, g.page, await tokenValues(db));
  if (!checked.ok) return fail(checked.error);
  if (!(await savePolicyDoc(db, g.page, checked.blocks))) return fail('You have no copy of this page yet. Make your own copy first.', 409);
  return ok({ saved: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await gate(req, ctx);
  if (!g.ok) return g.res;
  if (!(await discardPolicyDoc(getD1(), g.page))) return fail('This page already shows the ready-made policy.', 409);
  return ok({ discarded: true });
}
