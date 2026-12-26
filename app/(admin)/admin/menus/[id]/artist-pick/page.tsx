import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { getMenuById } from '@/lib/catalog';
import { hasOrderPolicies } from '@/lib/legal';
import { collectionDraftPieces, getArtistCollection } from '@/lib/artist-picks';
import ui from '../../../admin-ui.module.css';
import PickCount from './PickCount';
import styles from './ArtistPick.module.css';

async function saveCollection(menuId: number, form: FormData) {
  'use server';
  if ((await auth())?.user.role !== 'admin' || !hasOrderPolicies()) notFound();
  const db = getD1();
  const menu = await getMenuById(db, menuId);
  if (!menu) notFound();
  const pieces = await collectionDraftPieces(db, menuId);
  const ids = [...new Set([...form.getAll('piece').map(Number), ...pieces.filter((piece) => piece.locked).map((piece) => piece.id)])];
  const enabled = form.has('enabled');
  const priceCents = Math.round(Number(form.get('price')) * 100);
  const size = String(form.get('size') ?? '').trim().slice(0, 120);
  const path = `/admin/menus/${menuId}/artist-pick`;
  if (!Number.isSafeInteger(priceCents) || priceCents < 50 || priceCents > 999999 ||
      (enabled && ids.length < 2) || ids.some((id) => !pieces.some((p) => p.id === id))) {
    redirect(`${path}?error=invalid`);
  }

  const membership = JSON.stringify(ids);
  try {
    await db.batch([
      db.prepare(`INSERT INTO artist_pick_collections (menu_id, price_cents, size_note, enabled)
        VALUES (?, ?, ?, ?) ON CONFLICT(menu_id) DO UPDATE SET
        price_cents = excluded.price_cents, size_note = excluded.size_note, enabled = excluded.enabled`)
        .bind(menuId, priceCents, size, Number(enabled)),
      db.prepare(`DELETE FROM artist_pick_members WHERE menu_id = ?
        AND product_id NOT IN (SELECT value FROM json_each(?))`).bind(menuId, membership),
      db.prepare(`INSERT OR IGNORE INTO artist_pick_members (menu_id, product_id)
        SELECT ?, value FROM json_each(?)`).bind(menuId, membership),
    ]);
  } catch (err) {
    if (err instanceof Error && err.message.includes('artist_pick_membership_locked')) redirect(`${path}?error=locked`);
    throw err;
  }
  redirect(`${path}?saved=1`);
}

export const metadata = { title: 'Artist’s Pick collection' };

export default async function ManageArtistCollection({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  if (!hasOrderPolicies() || (await auth())?.user.role !== 'admin') notFound();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const db = getD1();
  const [menu, collection, pieces, message] = await Promise.all([
    getMenuById(db, id), getArtistCollection(db, id), collectionDraftPieces(db, id), searchParams,
  ]);
  if (!menu) notFound();

  const chosen = pieces.filter((piece) => piece.included || piece.locked).length;
  const savedNote = menu.status !== 'current' ? ' It opens for purchases when this menu is current.' : '';

  return (
    <div className={styles.page}>
      <div>
        <Link className={ui.back} href={`/admin/menus/${id}`}><ArrowLeft size={14} aria-hidden="true" /> Back to {menu.title}</Link>
        <h1 className={ui.title}>Artist’s Pick · {menu.title}</h1>
        <p className={ui.sub}>Set one fixed price for a surprise piece. Shoppers can add an optional Proud to Pay amount at checkout.</p>
      </div>
      {message.error && <p className={styles.error} role="alert">{message.error === 'locked'
        ? 'A piece already assigned to an Artist’s Pick cannot be removed from this collection. You can pause the collection instead.'
        : 'Enter a valid price and select at least two eligible pieces to enable Artist’s Pick.'}</p>}
      <form className={styles.form} action={saveCollection.bind(null, id)}>
        <section className={ui.section} aria-labelledby="pick-on-title">
          <h2 className={ui.sectionTitle} id="pick-on-title">Let buyers ask the artist to pick</h2>
          <label className={ui.toggle}>
            <span className={ui.toggleText}>
              Enable Artist’s Pick
              <small>Buyers pay one price and the artist chooses a piece for them from the list below. Needs a price and at least two pieces.</small>
            </span>
            <span className={ui.switch}>
              <input name="enabled" type="checkbox" defaultChecked={Boolean(collection?.enabled)} />
              <span />
            </span>
          </label>
          {collection && menu.status !== 'draft' && (
            <div className={styles.cardActions}>
              <Link className={ui.secondary} href={`/menus/${menu.slug}/artist-pick`}>View collection</Link>
            </div>
          )}
        </section>

        <section className={ui.section} aria-labelledby="pick-price-title">
          <h2 className={ui.sectionTitle} id="pick-price-title">Price and size</h2>
          <div className={`${ui.field} ${styles.priceField}`}>
            <label className={ui.label} htmlFor="pick-price">Collection price</label>
            <div className={ui.money}>
              <input className={ui.input} id="pick-price" name="price" type="number" inputMode="decimal" min=".50" max="9999.99" step=".01" required
                aria-describedby="pick-price-help" defaultValue={collection ? (collection.price_cents / 100).toFixed(2) : undefined} />
            </div>
            <p className={ui.help} id="pick-price-help">What a buyer pays for one surprise piece, before shipping and tax. $0.50 or more.</p>
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="pick-size">Size range <span className={ui.optional}>optional</span></label>
            <input className={ui.input} id="pick-size" name="size" maxLength={120} defaultValue={collection?.size_note} placeholder="About 3–5 inches"
              aria-describedby="pick-size-help" />
            <p className={ui.help} id="pick-size-help">Shown to buyers so they know roughly how big the piece will be.</p>
          </div>
        </section>

        <fieldset className={styles.pieces} id="pick-pieces">
          <legend className={ui.sectionTitle}>Pieces the artist can pick from</legend>
          <div className={styles.piecesHead}>
            <PickCount className={styles.count} listId="pick-pieces" initial={chosen} total={pieces.length} />
            <p className={ui.sectionHelp}>Use stocked pieces that don’t require the buyer to choose options or supply personalization.</p>
          </div>
          <ul className={styles.pieceRows}>
            {pieces.map((piece) => (
              <li key={piece.id}>
                <label className={styles.pieceRow} data-locked={piece.locked ? '' : undefined}>
                  <input name="piece" type="checkbox" value={piece.id} disabled={Boolean(piece.locked)}
                    defaultChecked={Boolean(piece.included)} />
                  <span className={styles.pieceName}>
                    {piece.name}
                    {piece.locked ? <> <span className={styles.pieceNote}>Included in an order</span></> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div className={styles.saveBar}>
          <span className={ui.saveStatus} data-tone={message.saved ? 'ok' : undefined} role="status" aria-live="polite">
            {message.saved ? `Saved.${savedNote}` : ''}
          </span>
          <button className={ui.primary} type="submit">Save collection</button>
        </div>
      </form>
    </div>
  );
}
