import { notFound, redirect } from 'next/navigation';
import { chooseArtistPick, makerChoices, type ArtistPickOrder } from '@/lib/artist-picks';
import { getD1 } from '@/lib/db';
import { menuPrice } from '@/lib/format';

async function savePick(orderId: number, form: FormData) {
  'use server';
  const { auth } = await import('@/lib/auth/config');
  if ((await auth())?.user.role !== 'admin') notFound();
  const piece = Number(form.get('piece'));
  const note = String(form.get('note') ?? '').trim();
  const saved = Number.isSafeInteger(piece) && piece > 0 && note.length > 0 && note.length <= 1000
    && await chooseArtistPick(getD1(), orderId, piece, note);
  redirect(`/admin/orders/${orderId}?pick=${saved ? 'saved' : 'unavailable'}`);
}

export default async function ArtistPickForm({ order, message, reservedName }: {
  order: ArtistPickOrder; message?: string; reservedName?: string;
}) {
  const editable = ['pending', 'processing'].includes(order.status) && !order.revealed_at;
  const choices = editable ? await makerChoices(getD1(), order) : [];
  if (editable && reservedName && !choices.some((p) => p.product_id === order.product_id)) {
    choices.unshift({ product_id: order.product_id, name: reservedName });
  }
  return (
    <section style={{ marginBlock: '1.5rem' }}>
      <h2 className="admin-h2">Artist’s Pick · {order.title}</h2>
      {order.extra_cents > 0 && <p>Proud to Pay {menuPrice(order.extra_cents / 100)}</p>}
      {message === 'saved' && <p role="status">Piece and note saved.</p>}
      {message === 'unavailable' && <p role="alert">Check that the piece is still available and add a note for the buyer.</p>}
      {editable ? (
        <form className="form-card" action={savePick.bind(null, order.order_id)}>
          <p>Confirm the reserved piece or choose another available piece the buyer doesn’t own. Include the note in the package.</p>
          <div className="form-row--tight">
            <label className="form-label" htmlFor="artist-product">Piece for this order</label>
            <select name="piece" id="artist-product" className="form-input" required defaultValue={order.product_id}>
              {choices.map((piece) => <option key={piece.product_id} value={piece.product_id}>{piece.name}</option>)}
            </select>
          </div>
          <div className="form-row--tight">
            <label className="form-label" htmlFor="artist-note">Note to go with the piece</label>
            <textarea name="note" id="artist-note" className="form-input" required maxLength={1000} defaultValue={order.artist_note} />
          </div>
          <div><button className="btn" type="submit">Save artist’s choice</button></div>
        </form>
      ) : order.artist_note && <p style={{ whiteSpace: 'pre-wrap' }}>{order.artist_note}</p>}
    </section>
  );
}
