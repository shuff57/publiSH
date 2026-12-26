import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { requireAdmin } from '@/lib/auth/guards';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { getPieceById, getPublicPiece } from '@/lib/catalog';
import { askFromSite, cachedCredits, ownPhoto, publishLink, refreshCredits, refreshForAdmin, removeFromSite, syncPiecesSoon } from '@/lib/credits-site';

// Admin → Pieces → a piece → Made with… (components/admin-ui/MadeWithPanel.tsx): this shop's "Made together" credits on
// publiSH's makers market (lib/credits-site.ts). GET sends any piece change publiSH hasn't heard yet (a save made
// while publiSH couldn't be reached) after the answer, never waiting on it, and reads the credits fresh from publiSH
// unless the shop's copy is under ADMIN_FRESH_SEC old or a try is already under way (refreshForAdmin: the site's
// signed asks are 60 an hour, and a try that didn't work waits ADMIN_RETRY_SEC), else the copy; POST asks a listed
// maker for a credit on one piece that is on the shop now, or withdraws or removes one. publiSH emails the partner;
// nothing shows until they say yes. No address of anyone's is ever here.
const WHY: Record<string, string> = {
  no_key: 'This site isn’t connected to publiSH yet, so it can’t ask.',
  not_listed: 'List your shop on the makers market first (Settings → Makers market). Only listed shops can credit a partner.',
  no_partner: 'That maker isn’t on the makers market now.',
  self: 'Pick another maker.',
  exists: 'You’ve already asked that maker about this piece.',
  busy: 'That’s a lot of requests for one day. Try again tomorrow.',
  unreachable: 'publiSH didn’t answer. Try again in a minute.',
  not_sent: 'The email to that maker couldn’t be sent. Try again later.',
  bad_photo: 'publiSH takes a photo only from this shop’s own address.',
  gone: 'That request is already gone.',
  bad_request: 'publiSH didn’t take the request.',
};

async function answer() {
  const c = await cachedCredits(getD1());
  return { connected: !!publishLink().key, me: c.me, makers: c.makers, asked: c.asked, fetchedAt: c.fetchedAt };
}

export async function GET() {
  if (site().showcase) return fail('Not here', 404);
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const db = getD1();
  const link = publishLink();
  syncPiecesSoon(db);
  await refreshForAdmin(db, link);
  return ok(await answer());
}

export async function POST(req: Request) {
  if (site().showcase) return fail('Not here', 404);
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const o = (json.body ?? {}) as Record<string, unknown>;
  const db = getD1();
  const link = publishLink();
  let result: string;
  if (o.action === 'remove') {
    const id = Number(o.id);
    if (!Number.isSafeInteger(id) || id < 1) return fail('Pick a request');
    result = await removeFromSite(link, id);
    if (result === 'removed') result = 'ok';
  } else if (o.action === 'ask') {
    const piece = await getPieceById(db, Number(o.pieceId));
    const partner = Number(o.partner);
    if (!piece) return fail('Piece not found', 404);
    if (!Number.isSafeInteger(partner) || partner < 1) return fail('Pick a maker.');
    // A piece that isn't on the shop (hidden, archived, or on a draft menu) has no page to link to.
    if (!piece.visible || !(await getPublicPiece(db, piece.slug))) return fail('Show this piece on the shop first: the credit links to its page.');
    // Only a photo uploaded to this shop: publiSH copies it from the shop's own address (lib/credit-photos.ts).
    result = await askFromSite(link, { partner, slug: piece.slug, name: piece.name, photo: ownPhoto(piece.images[0]) });
    if (result === 'sent') result = 'ok';
  } else {
    return fail('Unknown action');
  }
  await refreshCredits(db, link).catch(() => false);
  if (result !== 'ok') return fail(WHY[result] ?? WHY.bad_request, result === 'busy' ? 429 : 400);
  return ok(await answer());
}
