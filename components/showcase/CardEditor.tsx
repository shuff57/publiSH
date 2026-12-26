'use client';

// The free card's editor (/makers/card, lib/market-cards.ts). Plain fields, up to 8 pieces with a photo each, and
// "Bring in from Etsy". Photos are made smaller here first (lib/image-compress.ts), then checked again on the server
// and kept in publiSH's own storage; the preview shows them from there, never from the maker's device or from Etsy.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { compressImage } from '@/lib/image-compress';
import { CRAFTS } from '@/lib/market-crafts';
import { CARD_LIMITS, CARD_PIECES_MAX, CARD_PHOTO_PATH, type CardInput, type CardPiece } from '@/lib/market-cards-shared';
import { cardStyles as styles } from './CardShell';

type Piece = CardPiece & { id: number };
let nextId = 1;
const withId = (p: CardPiece): Piece => ({ ...p, id: nextId++ });
const blank = (): Piece => withId({ name: '', price: null, currency: 'USD', url: '', photoKey: '' });
/** How long "Undo" shows after Remove. It never removes anything itself: Remove only changes the unsaved form. */
export const UNDO_MS = 8000;

async function sendJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return (await res.json().catch(() => ({ ok: false, error: 'That didn’t go through. Try again.' }))) as Record<string, unknown>;
}
async function sendFile(url: string, file: File) {
  const form = new FormData();
  form.set('file', file);
  const res = await fetch(url, { method: 'POST', body: form });
  return (await res.json().catch(() => ({ ok: false, error: 'That didn’t go through. Try again.' }))) as Record<string, unknown>;
}

const SAVED: Record<string, string> = {
  pending: 'Saved. We look at every card before it shows. It goes on the market once we’ve said yes.',
  listed: 'Saved. Your card on the market shows the change now.',
  hidden: 'Saved. Your card isn’t showing on the market right now.',
};
/** A listed card whose shop link or a piece's link changed: off the market until the owner looks again. */
const REVIEW = 'Saved. A shop or piece link changed, and a new link waits for a look, so your card is off the market until we’ve said yes again.';

export default function CardEditor({ initial, isNew }: { initial: CardInput | null; isNew: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? '');
  const [craft, setCraft] = useState<string>(initial?.craft ?? '');
  const [town, setTown] = useState(initial?.town ?? '');
  const [blurb, setBlurb] = useState(initial?.blurb ?? '');
  const [shopUrl, setShopUrl] = useState(initial?.shopUrl ?? '');
  const [toolsNote, setToolsNote] = useState(initial?.toolsNote ?? '');
  const [pieces, setPieces] = useState<Piece[]>(() => (initial?.pieces ?? []).map(withId));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [etsyNote, setEtsyNote] = useState('');
  // The last piece taken out, and where it was, while "Undo" can still put it back. Saving ends it: the save drops
  // a photo only the removed piece used, once it is past the hour's grace (lib/market-cards.ts dropUnusedPhotos).
  const [undo, setUndo] = useState<{ piece: Piece; index: number } | null>(null);
  const [removedNote, setRemovedNote] = useState('');
  const [undoFocused, setUndoFocused] = useState(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'undo' | number | null>(null);

  // Focus follows Remove and Undo once the page shows the change: to Undo, or to the piece put back.
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    if (next === 'undo') undoRef.current?.focus();
    else document.getElementById(`p-name-${next}`)?.focus();
  }, [undo, pieces]);

  // Undo goes away after a while, but not while it has the keyboard (WCAG 2.2.1): the clock starts when focus leaves.
  useEffect(() => {
    if (!undo || undoFocused) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo, undoFocused]);

  function removePiece(id: number) {
    const index = pieces.findIndex((x) => x.id === id);
    if (index < 0) return;
    setUndo({ piece: pieces[index], index });
    // A second Remove must change the live region's words too, or it isn't read out: every other one ends in a
    // no-break space nobody sees.
    setRemovedNote((n) => (n === 'Piece removed.' ? 'Piece removed.\u00A0' : 'Piece removed.'));
    setPieces((ps) => ps.filter((x) => x.id !== id));
    focusNext.current = 'undo';
  }

  function undoRemove() {
    if (!undo) return;
    const { piece, index } = undo;
    setPieces((ps) => (ps.length >= CARD_PIECES_MAX ? ps : [...ps.slice(0, index), piece, ...ps.slice(index)]));
    setUndo(null);
    setUndoFocused(false);
    setRemovedNote('');
    focusNext.current = piece.id;
  }

  /** Ends the Undo window (a save, or Etsy pieces in place of these). */
  function forgetRemoved() {
    setUndo(null);
    setUndoFocused(false);
    setRemovedNote('');
  }

  const edit = (id: number, patch: Partial<CardPiece>) => setPieces((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  async function addPhoto(id: number, file: File | undefined) {
    if (!file) return;
    setError('');
    setBusy(`photo-${id}`);
    try {
      const small = await compressImage(file).catch(() => file);
      const r = await sendFile('/api/publish/card/photo', small);
      if (!r.ok) throw new Error(String(r.error ?? 'The photo didn’t go up.'));
      edit(id, { photoKey: String(r.key) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The photo didn’t go up.');
    } finally {
      setBusy('');
    }
  }

  async function fromEtsy(file: File | undefined) {
    if (!file) return;
    setError('');
    setEtsyNote('');
    setBusy('etsy');
    try {
      const r = await sendFile('/api/publish/card/etsy', file);
      if (!r.ok) throw new Error(String(r.error ?? 'That file couldn’t be read.'));
      const got = (r.pieces as CardPiece[]).map(withId);
      setPieces(got);
      forgetRemoved();
      const total = Number(r.total ?? got.length);
      const failed = (r.failed as { name: string; why: string }[]) ?? [];
      const whys = [...new Set(failed.map((f) => f.why))];
      setEtsyNote(
        [
          `${got.length} ${got.length === 1 ? 'piece' : 'pieces'} brought in${total > got.length ? ` (the first ${got.length} of ${total})` : ''}. Check them, then save.`,
          failed.length === got.length
            ? `None came with a photo (${whys.join('; ')}). Add a photo to each by hand.`
            : failed.length
              ? `${failed.length} came without a photo (${whys.join('; ')}). Add one to ${failed.length === 1 ? 'it' : 'each'} by hand.`
              : '',
        ]
          .filter(Boolean)
          .join(' ')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file couldn’t be read.');
    } finally {
      setBusy('');
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setDone('');
    setBusy('save');
    const r = await sendJson('/api/publish/card', {
      name,
      craft,
      town,
      blurb,
      shopUrl,
      toolsNote,
      pieces: pieces.map(({ name, price, currency, url, photoKey }) => ({ name, price, currency, url, photoKey })),
    });
    setBusy('');
    if (!r.ok) return setError(String(r.error ?? 'That didn’t save. Try again.'));
    forgetRemoved();
    setDone(r.review ? REVIEW : (SAVED[String(r.status)] ?? SAVED.pending));
    // The page's status line (and "Make" → "Your card") follows the save.
    router.refresh();
  }

  return (
    <form onSubmit={save} noValidate>
      <div className={styles.row}>
        <label htmlFor="c-name" className="form-label">Your name or your shop’s name</label>
        <input id="c-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={CARD_LIMITS.name} className="form-input" />
      </div>
      <div className={styles.two}>
        <div className={styles.row}>
          <label htmlFor="c-craft" className="form-label">Craft</label>
          <select id="c-craft" value={craft} onChange={(e) => setCraft(e.target.value)} required className="form-input">
            <option value="" disabled>Pick one</option>
            {CRAFTS.map((c) => (
              <option key={c.slug} value={c.slug}>{c.label}</option>
            ))}
          </select>
        </div>
        <div className={styles.row}>
          <label htmlFor="c-town" className="form-label">Town (optional)</label>
          <input id="c-town" value={town} onChange={(e) => setTown(e.target.value)} maxLength={CARD_LIMITS.town} autoComplete="address-level2" className="form-input" />
        </div>
      </div>
      <div className={styles.row}>
        <label htmlFor="c-blurb" className="form-label">A few lines about your work (optional)</label>
        <textarea id="c-blurb" value={blurb} onChange={(e) => setBlurb(e.target.value)} maxLength={CARD_LIMITS.blurb} rows={3} className="form-input" />
      </div>
      <div className={styles.row}>
        <label htmlFor="c-shop" className="form-label">Your shop’s link</label>
        <input id="c-shop" type="url" inputMode="url" value={shopUrl} onChange={(e) => setShopUrl(e.target.value)} required maxLength={500} placeholder="https://" className="form-input" />
        <p className={styles.hint}>Etsy, your own site, anywhere. It must start with https://. “Visit the shop” goes here.</p>
      </div>
      <div className={styles.row}>
        <label htmlFor="c-tools" className="form-label">How it’s made</label>
        <input id="c-tools" value={toolsNote} onChange={(e) => setToolsNote(e.target.value)} required maxLength={CARD_LIMITS.toolsNote} placeholder="Thrown on my own wheel. No AI images." className="form-input" />
        <p className={styles.hint}>Say what tools you use, AI included. Shoppers see this on your card.</p>
      </div>

      <h2 className={styles.sub} style={{ marginTop: 28 }}>Pieces</h2>
      <p className={styles.hint} style={{ marginBottom: 12 }}>
        Up to {CARD_PIECES_MAX}. Every piece needs at least one real photo of the real thing. Each one links to your shop, or to its own page if you add one.
      </p>
      <div className={styles.row}>
        <label htmlFor="c-etsy" className="form-label">Bring in from Etsy (optional)</label>
        <input id="c-etsy" type="file" accept=".csv,text/csv" disabled={!!busy} onChange={(e) => fromEtsy(e.currentTarget.files?.[0])} className="form-input" />
        <p className={styles.hint}>
          On Etsy: Shop Manager → Settings → Options → Download Data, then Download CSV for your listings. We keep your first {CARD_PIECES_MAX} listings and copy one photo each. This replaces the pieces below.
        </p>
        {/* Always on the page, so a screen reader hears each new line (a live region added with its words in is often missed). */}
        <p className={busy === 'etsy' ? styles.hint : styles.ok} role="status" data-etsy-status style={busy === 'etsy' || etsyNote ? undefined : { margin: 0 }}>
          {busy === 'etsy' ? 'Reading your file and copying photos…' : etsyNote}
        </p>
      </div>

      {pieces.length > 0 && (
        <ul className={styles.pieces}>
          {pieces.map((p, i) => (
            <li key={p.id} className={styles.piece}>
              <div className={styles.shot}>
                {p.photoKey ? (
                  // eslint-disable-next-line @next/next/no-img-element -- served from publiSH's own storage
                  <img src={`${CARD_PHOTO_PATH}${p.photoKey}`} alt="" width={224} height={224} />
                ) : (
                  <span>{busy === `photo-${p.id}` ? 'Adding…' : 'Needs a photo'}</span>
                )}
              </div>
              <div className={styles.pieceFields}>
                <div className={styles.pieceRow}>
                  <div className={styles.row} style={{ margin: 0 }}>
                    <label htmlFor={`p-name-${p.id}`} className="form-label">Piece {i + 1}</label>
                    <input id={`p-name-${p.id}`} value={p.name} onChange={(e) => edit(p.id, { name: e.target.value })} maxLength={CARD_LIMITS.pieceName} className="form-input" />
                  </div>
                  <div className={styles.row} style={{ margin: 0 }}>
                    <label htmlFor={`p-price-${p.id}`} className="form-label">Price (optional)</label>
                    <input
                      id={`p-price-${p.id}`}
                      inputMode="decimal"
                      value={p.price ?? ''}
                      onChange={(e) => edit(p.id, { price: e.target.value === '' ? null : (e.target.value as unknown as number) })}
                      className="form-input"
                    />
                  </div>
                </div>
                <div className={styles.row} style={{ margin: 0 }}>
                  <label htmlFor={`p-url-${p.id}`} className="form-label">Its own link (optional)</label>
                  <input id={`p-url-${p.id}`} type="url" inputMode="url" value={p.url} onChange={(e) => edit(p.id, { url: e.target.value })} placeholder="https://" className="form-input" aria-describedby={`p-url-${p.id}-hint`} />
                  <p id={`p-url-${p.id}-hint`} className={styles.hint}>The page for just this piece in your shop, starting with https://. Leave it empty and the piece links to your shop.</p>
                </div>
                <div className={styles.actions}>
                  <label className={styles.linkish}>
                    {p.photoKey ? 'Change photo' : 'Add a photo'}
                    <span className="sr-only"> for piece {i + 1}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!!busy} onChange={(e) => addPhoto(p.id, e.currentTarget.files?.[0])} className="sr-only" />
                  </label>
                  <button type="button" className={styles.linkish} onClick={() => removePiece(p.id)}>
                    Remove<span className="sr-only"> piece {i + 1}</span>
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {/* Always on the page, so a screen reader hears "Piece removed."; Undo sits beside it, outside the live region. */}
      <div className={styles.undoRow} style={removedNote ? undefined : { margin: 0 }}>
        <p className={styles.ok} role="status" data-remove-status style={{ margin: 0 }}>{removedNote}</p>
        {undo && pieces.length < CARD_PIECES_MAX && (
          <button
            ref={undoRef}
            type="button"
            className={styles.linkish}
            onClick={undoRemove}
            onFocus={() => setUndoFocused(true)}
            onBlur={() => setUndoFocused(false)}
          >
            Undo<span className="sr-only"> removing piece {undo.index + 1}</span>
          </button>
        )}
      </div>
      {pieces.length < CARD_PIECES_MAX && (
        <button type="button" className="btn-outline" onClick={() => setPieces((ps) => [...ps, blank()])}>
          Add a piece
        </button>
      )}

      <div className={styles.saveBar}>
        <button type="submit" className="btn" disabled={!!busy}>{busy === 'save' ? 'Saving…' : isNew ? 'Send my card' : 'Save'}</button>
        {error && <p className={`form-error ${styles.error}`} role="alert" style={{ margin: 0 }}>{error}</p>}
        <p className={styles.ok} role="status" data-save-status style={{ margin: 0 }}>{done}</p>
      </div>
    </form>
  );
}
