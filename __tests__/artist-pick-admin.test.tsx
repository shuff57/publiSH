// Admin → Artist's Pick page (UX council A07): the on/off switch has its own card above the pieces, each piece is a
// labelled row in a "Pieces the artist can pick from" card with a count, the price field is styled like other admin
// fields, View collection is an outlined link inside a card, Save is the only filled button, and a save says "Saved".
// The form's field names and values are unchanged, so the save action reads the same data as before.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Piece = { id: number; name: string; included: number; locked: number };
const state = vi.hoisted(() => ({
  menu: { id: 7, title: 'After the Rain', slug: 'after-the-rain', status: 'current' } as { id: number; title: string; slug: string; status: string },
  collection: { price_cents: 5800, size_note: 'About 3–5 inches', enabled: 1 } as null | { price_cents: number; size_note: string; enabled: number },
  pieces: [] as Piece[],
}));

vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/db', () => ({ getD1: () => ({}) }));
vi.mock('@/lib/legal', () => ({ hasOrderPolicies: () => true }));
vi.mock('@/lib/catalog', () => ({ getMenuById: async () => state.menu }));
vi.mock('@/lib/artist-picks', () => ({
  getArtistCollection: async () => state.collection,
  collectionDraftPieces: async () => state.pieces,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    <a href={href} className={className}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));

const { default: Page } = await import('@/app/(admin)/admin/menus/[id]/artist-pick/page');
const { countChosen } = await import('@/app/(admin)/admin/menus/[id]/artist-pick/PickCount');

const DIR = path.join(process.cwd(), 'app/(admin)/admin/menus/[id]/artist-pick');
const source = readFileSync(path.join(DIR, 'page.tsx'), 'utf8');

async function render(search: { saved?: string; error?: string } = {}) {
  const el = await Page({ params: Promise.resolve({ id: '7' }), searchParams: Promise.resolve(search) });
  return renderToStaticMarkup(el);
}

/** The <input …> tags in the markup with their attributes, in page order. */
function inputs(html: string) {
  return [...html.matchAll(/<input\b([^>]*)>/g)].map((m) => {
    const attrs = Object.fromEntries([...m[1].matchAll(/([a-zA-Z-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
    return { at: m.index!, attrs };
  });
}

beforeEach(() => {
  state.menu = { id: 7, title: 'After the Rain', slug: 'after-the-rain', status: 'current' };
  state.collection = { price_cents: 5800, size_note: 'About 3–5 inches', enabled: 1 };
  state.pieces = [
    { id: 11, name: 'River Stone', included: 1, locked: 0 },
    { id: 12, name: 'Moss', included: 1, locked: 0 },
    { id: 13, name: 'Rainline', included: 1, locked: 1 },
    { id: 14, name: 'Silt', included: 0, locked: 0 },
    { id: 15, name: 'Puddle', included: 0, locked: 0 },
  ];
});

describe('Artist’s Pick admin page', () => {
  it('puts the Enable switch in its own card above the pieces list, not inside it', async () => {
    const html = await render();
    const onCard = html.indexOf('Let buyers ask the artist to pick');
    const fieldsetOpen = html.indexOf('<fieldset');
    const fieldsetClose = html.indexOf('</fieldset>');
    const enabled = inputs(html).find((i) => i.attrs.name === 'enabled')!;
    expect(onCard).toBeGreaterThan(-1);
    expect(enabled.at).toBeGreaterThan(onCard);
    expect(enabled.at).toBeLessThan(fieldsetOpen);
    // Its own labelled switch row with a one-line explanation.
    const label = html.slice(html.lastIndexOf('<label', enabled.at), html.indexOf('</label>', enabled.at));
    expect(label).toContain('Enable Artist’s Pick');
    expect(label).toContain('<small>Buyers pay one price and the artist chooses a piece');
    // No other control sits between the fieldset tags except the piece boxes.
    const inside = inputs(html).filter((i) => i.at > fieldsetOpen && i.at < fieldsetClose);
    expect(inside.map((i) => i.attrs.name)).toEqual(['piece', 'piece', 'piece', 'piece', 'piece']);
  });

  it('groups the pieces in a titled card, one labelled row each, with a chosen count', async () => {
    const html = await render();
    expect(html).toMatch(/<fieldset[^>]*><legend[^>]*>Pieces the artist can pick from<\/legend>/);
    // Locked pieces count as chosen: the save keeps them.
    expect(html).toContain('3 of 5 chosen');
    for (const piece of state.pieces) {
      expect(html).toMatch(new RegExp(`<label[^>]*><input[^>]*value="${piece.id}"[^>]*/><span[^>]*>${piece.name}`));
    }
    expect(html).toMatch(/Rainline <span[^>]*>Included in an order<\/span>/);
  });

  it('counts an empty list as 0 of N', async () => {
    state.pieces = state.pieces.map((p) => ({ ...p, included: 0, locked: 0 }));
    expect(await render()).toContain('0 of 5 chosen');
  });

  it('keeps every field name, value and default the save action reads', async () => {
    const html = await render();
    const all = inputs(html);
    expect(all.map((i) => i.attrs.name)).toEqual(['enabled', 'price', 'size', 'piece', 'piece', 'piece', 'piece', 'piece']);
    const byName = (n: string) => all.filter((i) => i.attrs.name === n).map((i) => i.attrs);
    expect(byName('enabled')[0]).toMatchObject({ type: 'checkbox', checked: '' });
    expect(byName('price')[0]).toMatchObject({
      type: 'number', min: '.50', max: '9999.99', step: '.01', required: '', value: '58.00', inputMode: 'decimal', id: 'pick-price',
    });
    expect(byName('size')[0]).toMatchObject({ maxLength: '120', value: 'About 3–5 inches', id: 'pick-size' });
    const pieces = byName('piece');
    expect(pieces.map((p) => p.value)).toEqual(['11', '12', '13', '14', '15']);
    expect(pieces.map((p) => 'checked' in p)).toEqual([true, true, true, false, false]);
    expect(pieces.map((p) => 'disabled' in p)).toEqual([false, false, true, false, false]);
    expect(pieces.every((p) => p.type === 'checkbox')).toBe(true);
  });

  it('labels the price field above it with a dollar prefix and a helper line', async () => {
    const html = await render();
    expect(html).toMatch(/<label[^>]*for="pick-price"[^>]*>Collection price<\/label><div class="[^"]*money[^"]*"><input/);
    expect(html).toContain('aria-describedby="pick-price-help"');
    expect(html).toMatch(/id="pick-price-help"[^>]*>What a buyer pays for one surprise piece/);
    expect(html).toMatch(/<label[^>]*for="pick-size"[^>]*>Size range/);
  });

  it('has exactly one filled button (Save) and View collection as an outlined link inside a card', async () => {
    const html = await render();
    expect(source.match(/ui\.primary\b/g)).toHaveLength(1);
    expect(source).not.toMatch(/className="btn\b/);
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Save collection<\/button>/);
    expect(source).toMatch(/<Link className=\{ui\.secondary\} href=\{`\/menus\/\$\{menu\.slug\}\/artist-pick`\}>View collection<\/Link>/);
    const link = html.indexOf('>View collection</a>');
    const formOpen = html.indexOf('<form');
    const firstSectionEnd = html.indexOf('</section>');
    expect(link).toBeGreaterThan(formOpen);
    expect(link).toBeLessThan(firstSectionEnd);
  });

  it('hides View collection for a draft menu or before a collection exists', async () => {
    state.menu = { ...state.menu, status: 'draft' };
    expect(await render()).not.toContain('View collection');
    state.menu = { ...state.menu, status: 'current' };
    state.collection = null;
    expect(await render()).not.toContain('View collection');
  });

  it('says Saved in a status region after a save, and nothing there before', async () => {
    const before = await render();
    expect(before).toMatch(/<span[^>]*role="status"[^>]*><\/span>/);
    const after = await render({ saved: '1' });
    expect(after).toMatch(/<span[^>]*data-tone="ok"[^>]*role="status"[^>]*>Saved\.<\/span>/);
    state.menu = { ...state.menu, status: 'upcoming' };
    expect(await render({ saved: '1' })).toContain('Saved. It opens for purchases when this menu is current.');
  });

  it('keeps the same error messages as an alert', async () => {
    expect(await render({ error: 'invalid' })).toMatch(
      /role="alert"[^>]*>Enter a valid price and select at least two eligible pieces to enable Artist’s Pick\.<\/p>/);
    expect(await render({ error: 'locked' })).toContain(
      'A piece already assigned to an Artist’s Pick cannot be removed from this collection. You can pause the collection instead.');
  });

  it('keeps the save bar in the form column, sticky above the phone tab bar', () => {
    const css = readFileSync(path.join(DIR, 'ArtistPick.module.css'), 'utf8');
    expect(css).toMatch(/\.saveBar \{[^}]*position: sticky;/);
    expect(css).not.toMatch(/position: fixed/);
    expect(css).toMatch(/@media \(max-width: 767px\)[\s\S]*\.saveBar \{ bottom: calc\(60px \+ env\(safe-area-inset-bottom\)\)/);
    expect(css).toMatch(/\.pieceRow \{[^}]*min-height: 44px;/);
    expect(css).toMatch(/\.pieceRow:has\(input:focus-visible\) \{ outline: 2px/);
    expect(source).toMatch(/<div className=\{styles\.saveBar\}>/);
    expect(source.indexOf('styles.saveBar')).toBeLessThan(source.indexOf('</form>'));
  });
});

describe('countChosen', () => {
  it('counts ticked and locked piece boxes', () => {
    const fake = { querySelectorAll: (sel: string) => ({ length: sel === 'input[name="piece"]:checked, input[name="piece"]:disabled' ? 4 : -1 }) };
    expect(countChosen(fake)).toBe(4);
  });
});
