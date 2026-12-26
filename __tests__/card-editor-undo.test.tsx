// @vitest-environment happy-dom
// "Remove" on a free card's piece (components/showcase/CardEditor.tsx) can be undone for a few seconds: Undo puts the
// same piece back in the same place, screen readers hear "Piece removed.", and focus goes to Undo, then back to the
// piece. Remove only changes the unsaved form; the timer never removes anything. Made-up makers and pieces only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }));

const { default: CardEditor, UNDO_MS } = await import('@/components/showcase/CardEditor');
const { CARD_PIECES_MAX } = await import('@/lib/market-cards-shared');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = 'cards/aaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbb.jpg';
const card = {
  name: 'Test Pottery',
  craft: 'ceramics',
  town: '',
  blurb: '',
  shopUrl: 'https://shop.example.test',
  toolsNote: 'Thrown on my own wheel.',
  pieces: [
    { name: 'Test Bowl', price: 40, currency: 'USD', url: '', photoKey: '' },
    { name: 'Test Mug', price: 18, currency: 'USD', url: 'https://shop.example.test/mug', photoKey: PHOTO },
    { name: 'Test Vase', price: null, currency: 'USD', url: '', photoKey: '' },
  ],
};

let root: Root | null = null;
let el: HTMLElement;
beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = async (initial = card) => act(async () => root!.render(<CardEditor initial={initial as never} isNew={false} />));
const button = (start: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(start));
const removeButton = (n: number) => [...document.querySelectorAll('button')].find((b) => b.textContent === `Remove piece ${n}`);
const click = async (b: Element | null | undefined) => {
  expect(b).toBeTruthy();
  await act(async () => (b as HTMLElement).click());
};
const names = () => [...document.querySelectorAll<HTMLInputElement>('input[id^="p-name-"]')].map((i) => i.value);
const status = () => document.querySelector('[data-remove-status]');

describe('Undo after Remove on a card’s piece', () => {
  it('puts the piece back in its place, with the same fields and photo, and focus on its first field', async () => {
    await render();
    const mugField = document.querySelectorAll<HTMLInputElement>('input[id^="p-name-"]')[1];
    await click(removeButton(2));
    expect(names()).toEqual(['Test Bowl', 'Test Vase']);
    expect(document.querySelector(`img[src$="${PHOTO}"]`)).toBeNull();

    await click(button('Undo'));
    expect(names()).toEqual(['Test Bowl', 'Test Mug', 'Test Vase']);
    const back = document.querySelectorAll<HTMLInputElement>('input[id^="p-name-"]')[1];
    expect(back.id).toBe(mugField.id);
    expect((document.getElementById(back.id.replace('name', 'price')) as HTMLInputElement).value).toBe('18');
    expect((document.getElementById(back.id.replace('name', 'url')) as HTMLInputElement).value).toBe('https://shop.example.test/mug');
    expect(document.querySelector(`img[src$="${PHOTO}"]`)).toBeTruthy();
    expect(document.activeElement).toBe(back);
    expect(button('Undo')).toBeUndefined();
    expect(status()?.textContent).toBe('');
  });

  it('says "Piece removed." in a status region that was on the page before, and moves focus to Undo', async () => {
    await render();
    const region = status();
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.textContent).toBe('');
    await click(removeButton(1));
    expect(status()).toBe(region);
    expect(region?.textContent).toBe('Piece removed.');
    const undo = button('Undo');
    expect(undo?.textContent).toBe('Undo removing piece 1');
    expect(document.activeElement).toBe(undo);
    // Undo is beside the live region, not in it, so it isn't read out as part of the news.
    expect(region?.contains(undo!)).toBe(false);
  });

  it('announces a second Remove too, though the words are the same, and Undo then brings back the last one', async () => {
    await render();
    await click(removeButton(1));
    const first = status()?.textContent;
    await click(removeButton(1));
    const second = status()?.textContent;
    // The text node changes, so a screen reader hears it again; it still reads "Piece removed." on screen.
    expect(second).not.toBe(first);
    expect(second?.trim()).toBe('Piece removed.');
    expect(document.activeElement).toBe(button('Undo'));
    await click(button('Undo'));
    expect(names()).toEqual(['Test Mug', 'Test Vase']);
  });

  it('only takes away Undo when the time is up, and never while Undo has focus', async () => {
    vi.useFakeTimers();
    await render();
    await click(removeButton(3));
    // Focus is on Undo: the clock waits.
    await act(async () => vi.advanceTimersByTime(UNDO_MS * 3));
    expect(button('Undo')).toBeTruthy();
    // Focus moves on: after UNDO_MS, Undo goes, and nothing else changes.
    await act(async () => (document.getElementById('c-name') as HTMLInputElement).focus());
    await act(async () => vi.advanceTimersByTime(UNDO_MS - 1));
    expect(button('Undo')).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(1));
    expect(button('Undo')).toBeUndefined();
    expect(names()).toEqual(['Test Bowl', 'Test Mug']);
    expect(status()?.textContent).toBe('Piece removed.');
  });

  it('saves without the removed piece, and a save ends Undo (the save may drop its photo)', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true, status: 'listed' }));
      })
    );
    await render();
    await click(removeButton(2));
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    const body = sent[0] as { pieces: { name: string; photoKey: string }[] };
    expect(body.pieces.map((p) => p.name)).toEqual(['Test Bowl', 'Test Vase']);
    expect(body.pieces.some((p) => p.photoKey === PHOTO)).toBe(false);
    expect(button('Undo')).toBeUndefined();
    expect(status()?.textContent).toBe('');
  });

  it('keeps Undo when the save fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'Try again.' }))));
    await render();
    await click(removeButton(2));
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    expect(button('Undo')).toBeTruthy();
    await click(button('Undo'));
    expect(names()).toEqual(['Test Bowl', 'Test Mug', 'Test Vase']);
  });

  it('never puts a piece back past the most a card can hold', async () => {
    const full = { ...card, pieces: Array.from({ length: CARD_PIECES_MAX }, (_, i) => ({ name: `Test Piece ${i + 1}`, price: null, currency: 'USD', url: '', photoKey: '' })) };
    await render(full);
    await click(removeButton(1));
    expect(button('Undo')).toBeTruthy();
    await click(button('Add a piece'));
    expect(names()).toHaveLength(CARD_PIECES_MAX);
    expect(button('Undo')).toBeUndefined();
  });
});
