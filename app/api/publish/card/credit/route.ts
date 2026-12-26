import { getD1 } from '@/lib/db';
import { sessionSignIn } from '@/lib/market-cards';
import { answerCredit, askCredit, creditParties, removeCredit, signedInMakers } from '@/lib/credits';
import { marketBucket } from '@/lib/market-bucket';
import { CARD_PHOTO_PATH } from '@/lib/market-cards-shared';
import { sendEmail } from '@/lib/email/transport';
import { refuse, see } from '../_shared';

// POST /api/publish/card/credit (form): a signed-in maker's "Made together" credits (lib/credits.ts), through the
// makers' own emailed sign-in. A sign-in acts for the address's own card and the one hosted shop its link was for
// (lib/credits.ts signedInScope); an answer or a remove acts as whichever of them is on the credit. Another shop of
// the same address is answered from its own email's link.
// - action=ask, piece=<photo key>, partner=<maker id>: a free card's maker asks a listed maker for a credit on one of
//   their card's pieces. A hosted shop asks from its own admin instead (app/api/publish/credits).
// - action=accept|decline, id: the partner answers a request made to them.
// - action=remove, id: either side takes a credit off (the seller can also withdraw a request).
// Same-origin only; every answer goes back to the page it came from with a short word in the address.
const okId = (v: FormDataEntryValue | null | undefined) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const origin = new URL(req.url).origin;
  const db = getD1();
  const form = await req.formData().catch(() => null);
  const back = form?.get('back') === 'card' ? '/makers/card' : '/makers/credits';
  const owned = await signedInMakers(db, await sessionSignIn(db, req.headers.get('cookie')));
  if (!owned.length) return see(origin, '/makers/new?error=signed_out');
  const action = String(form?.get('action') ?? '');
  const id = okId(form?.get('id'));
  if (action === 'accept' || action === 'decline' || action === 'remove') {
    const parties = await creditParties(db, id);
    if (action === 'remove') {
      const m = parties && owned.find((x) => x.id === parties.sellerId || x.id === parties.partnerId);
      return see(origin, `${back}?credit=${m && (await removeCredit(db, m.id, id, { bucket: marketBucket() })) ? 'removed' : 'gone'}`);
    }
    const partner = parties && owned.find((x) => x.id === parties.partnerId);
    const r = partner ? await answerCredit(db, partner, id, action === 'accept') : 'gone';
    return see(origin, `${back}?credit=${r === 'ok' ? (action === 'accept' ? 'accepted' : 'declined') : r}`);
  }
  if (action === 'ask') {
    // Only a free card asks from here, and only about a piece on its own card.
    const me = owned.find((x) => x.kind === 'card');
    if (!me) return see(origin, `${back}?credit=bad`);
    const key = String(form?.get('piece') ?? '');
    const piece = await db
      .prepare('SELECT name, photo, url, photo_key FROM maker_pieces WHERE maker_id = ? AND photo_key = ? ORDER BY position, id LIMIT 1')
      .bind(me.id, key)
      .first<{ name: string; photo: string; url: string; photo_key: string }>();
    if (!piece) return see(origin, `${back}?credit=bad`);
    const r = await askCredit(
      db,
      me.id,
      okId(form?.get('partner')),
      { ref: { kind: 'card', key: piece.photo_key }, name: piece.name, photo: `${CARD_PHOTO_PATH}${piece.photo_key}`, url: piece.url },
      { send: sendEmail, origin: process.env.NEXT_PUBLIC_SITE_URL || undefined }
    );
    return see(origin, `${back}?credit=${r}`);
  }
  return see(origin, `${back}?credit=bad`);
}
