// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Menu, Piece } from '@/lib/catalog-types';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }), usePathname: () => '/admin/pieces/7' }));

const { default: PieceForm } = await import('@/components/admin-ui/PieceForm');
const { default: PhotoPicker } = await import('@/components/admin-ui/PhotoPicker');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const menus: Menu[] = [
  { id: 1, slug: 'winter', title: 'Winter', served: '', status: 'current', accent: '#fff', note: '', cover: null, courses: ['Ornaments'] },
];
const originalPhoto = '/api/images/products/snowflake.jpg';
const piece = (over: Partial<Piece> = {}): Piece => ({
  id: 7, slug: 'snowflake', name: 'Snowflake', menuId: 1, course: 'Ornaments', short: '', story: 'A lattice.', material: '', care: '',
  price: 24, images: [originalPhoto], finishes: [], sizes: [], optionNames: { first: '', second: '' }, personalization: null,
  stock: { kind: 'made-to-order', leadDays: 7 }, visible: true, position: 0, ...over,
});

let root: Root | undefined;
let box: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  box?.remove();
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  push.mockClear();
  refresh.mockClear();
});

function mount(element: ReactElement) {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root!.render(element));
  return box;
}

function button(parent: Element, label: string, exact = true) {
  const element = [...parent.querySelectorAll('button')].find(button => {
    const text = button.textContent?.trim() ?? '';
    return exact ? text === label : text.startsWith(label);
  });
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}

function click(parent: Element, label: string, exact = true) {
  act(() => button(parent, label, exact).click());
}

function field(selector: string, parent: Element = box) {
  const element = parent.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`Missing field: ${selector}`);
  return element;
}

function fill(selector: string, value: string) {
  const element = field(selector);
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function unloadWarns() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function openMore() {
  const more = box.querySelector<HTMLDetailsElement>('#pf-more')!;
  act(() => {
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
  });
  return more;
}

function openExtra(label: string) {
  openMore();
  click(box.querySelector('[aria-label="Extra options"]')!, label, false);
}

async function receipt() {
  return new Response(JSON.stringify({ success: true }));
}

describe('Remove product', () => {
  it('keeps removal in its own disclosure after the editing fields and before Save changes', () => {
    mount(<PieceForm menus={menus} piece={piece()} />);
    const save = button(box, 'Save changes');
    const remove = button(box, 'Delete it');
    const disclosure = remove.closest('details')!;
    expect(disclosure.open).toBe(false);
    expect(disclosure.querySelector('summary')?.textContent).toBe('Hide or delete this product');
    expect(disclosure.textContent).toContain('Past orders keep their record of this product.');
    expect(disclosure.contains(save)).toBe(false);
    const more = box.querySelector('#pf-more')!;
    expect(more.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(disclosure.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([{}, { piece: piece(), quickEdit: true }])('omits removal while creating a product or editing only stock and price', props => {
    const markup = renderToStaticMarkup(<PieceForm menus={menus} {...props} />);
    expect(markup).toContain('id="pf-price"');
    expect(markup).not.toContain('elete this product');
  });

  it('asks for confirmation before archiving and clears the leave warning only on success', async () => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 })).mockImplementation(receipt);
    vi.stubGlobal('fetch', request);
    mount(<PieceForm menus={menus} piece={piece()} />);
    fill('#pf-name', 'Snowflake pendant');
    button(box, 'Delete it').closest('details')!.open = true;

    click(box, 'Delete it');
    expect(confirm).toHaveBeenCalledWith('Delete "Snowflake"? It leaves your shop for good. Past orders keep their record of it.');
    expect(request).not.toHaveBeenCalled();
    expect(unloadWarns()).toBe(true);

    await act(async () => button(box, 'Delete it').click());
    expect(box.querySelector('[role="alert"]')?.textContent).toBe('It wasn’t deleted. Try again.');
    expect(unloadWarns()).toBe(true);
    expect(push).not.toHaveBeenCalled();

    await act(async () => button(box, 'Delete it').click());
    expect(request).toHaveBeenLastCalledWith('/api/admin/pieces/7', { method: 'DELETE' });
    expect(push).toHaveBeenCalledWith('/admin/pieces');
    expect(unloadWarns()).toBe(false);
  });
});

describe('Unsaved changes', () => {
  it('starts clean, warns until edits are saved, and keeps fields across the extra choices', async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Try again' }), { status: 500 }))
      .mockImplementation(receipt);
    vi.stubGlobal('fetch', request);
    mount(<PieceForm menus={menus} piece={piece()} />);
    expect(box.textContent).not.toContain('Unsaved changes');
    expect(unloadWarns()).toBe(false);

    fill('#pf-name', 'Snowflake pendant');
    fill('#pf-price', '30');
    fill('#pf-story', 'Light and lacy.');
    fill('#pf-lead', '9');
    openExtra('A name on it, what it is made of, how to look after it');
    fill('#pf-material', 'Matte PLA');
    expect(field('#pf-name').value).toBe('Snowflake pendant');
    expect(field('#pf-story').value).toBe('Light and lacy.');
    expect(box.textContent).toContain('Unsaved changes');
    expect(unloadWarns()).toBe(true);

    await act(async () => button(box, 'Save changes').click());
    expect(box.querySelector('[role="alert"]')?.textContent).toBe('Try again');
    expect(box.textContent).toContain('Unsaved changes');
    expect(unloadWarns()).toBe(true);
    expect(push).not.toHaveBeenCalled();

    await act(async () => button(box, 'Save changes').click());
    expect(request.mock.calls[1][0]).toBe('/api/admin/pieces/7');
    expect(request.mock.calls[1][1].method).toBe('PUT');
    expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
      name: 'Snowflake pendant', price: 30, story: 'Light and lacy.', images: [originalPhoto], material: 'Matte PLA',
      stock: { kind: 'made-to-order', leadDays: 9 }, visible: true,
    });
    expect(box.textContent).not.toContain('Unsaved changes');
    expect(unloadWarns()).toBe(false);
  });

  it('carries price and stock into the full editor without losing existing options', async () => {
    const request = vi.fn().mockImplementation(receipt);
    vi.stubGlobal('fetch', request);
    const finishes = [{ name: 'Ivory', hex: '#E9E1D0' }, { name: 'Unpainted', hex: '' }];
    const sizes = [{ label: 'Large', priceDelta: 5 }];
    mount(<PieceForm menus={menus} piece={piece({ finishes, sizes })} quickEdit />);
    expect(button(box, 'Save').disabled).toBe(true);
    fill('#pf-price', '30');
    fill('#pf-lead', '9');
    click(box, 'Change something else', false);
    expect(field('#pf-price').value).toBe('30');
    expect(field('#pf-lead').value).toBe('9');
    expect(unloadWarns()).toBe(true);
    await act(async () => button(box, 'Save changes').click());
    expect(request.mock.calls[0][1].method).toBe('PUT');
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
      price: 30, stock: { kind: 'made-to-order', leadDays: 9 }, finishes, sizes,
      previous: { price: 24, stock: { kind: 'made-to-order', leadDays: 7 }, visible: true },
    });
  });
});

describe('Photos card', () => {
  // The upload goes out with XMLHttpRequest, which can say how much has gone (sendForm, upload-progress.test.ts). Without one it
  // is a plain fetch, which these tests answer.
  beforeEach(() => vi.stubGlobal('XMLHttpRequest', undefined));
  const css = readFileSync('components/admin-ui/PhotoPicker.module.css', 'utf8');
  function Picker({ initial = [], max }: { initial?: string[]; max?: number }) {
    const [photos, setPhotos] = useState(initial);
    return <PhotoPicker value={photos} onChange={setPhotos} folder="Snowflake Pendant" max={max} />;
  }

  function drop(target: HTMLElement, file: File) {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [file] } });
    target.dispatchEvent(event);
  }

  it('has a dashed drop area, a first-photo action, and separate camera and site library controls', () => {
    mount(<Picker />);
    expect(box.querySelector(':scope > div > p')?.textContent).toBe('Drop photos here');
    expect(css).toMatch(/\.drop\s*\{[^}]*border:\s*1px dashed/);
    expect(button(box, 'Choose photos').className).toContain('primary');
    expect(button(box, 'Take photo').className).toContain('secondary');
    expect(button(box, 'Photos on this site').getAttribute('aria-haspopup')).toBe('dialog');
    expect(box.querySelector('input[capture="environment"]')).not.toBeNull();
  });

  it('uploads through drop and the file input, and explains a refused file without removing photos', async () => {
    const firstFile = new File(['image'], 'one.jpg', { type: 'image/jpeg' });
    const secondFile = new File(['second'], 'two.jpg', { type: 'image/jpeg' });
    const request = vi.fn(async (_url: string, init: RequestInit) => {
      const data = init.body as FormData;
      const file = data.get('file') as File;
      const url = '/api/images/products/' + file.name;
      return new Response(JSON.stringify({ success: true, data: { url } }));
    });
    vi.stubGlobal('fetch', request);
    mount(<Picker initial={[originalPhoto]} />);
    const picker = box.firstElementChild as HTMLElement;
    await act(async () => drop(picker, firstFile));
    expect(request).toHaveBeenLastCalledWith('/api/admin/upload', expect.objectContaining({ method: 'POST' }));
    expect((request.mock.calls[0][1].body as FormData).get('productSlug')).toBe('snowflake-pendant');

    const files = new DataTransfer();
    files.items.add(secondFile);
    const input = field('input[type="file"][multiple]');
    Object.defineProperty(input, 'files', { configurable: true, get: () => files.files });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(request).toHaveBeenCalledTimes(2);
    expect(box.querySelector('img[alt="Photo 3"]')).not.toBeNull();

    await act(async () => drop(picker, new File(['text'], 'notes.txt', { type: 'text/plain' })));
    expect(request).toHaveBeenCalledTimes(2);
    expect(box.querySelector('[role="alert"]')?.textContent).toContain('This is a text file. Use JPG, PNG or WebP.');
    click(box, 'Dismiss');
    expect(box.querySelectorAll('img[alt^="Photo "]')).toHaveLength(3);
  });

  it('sends a drop inside the site library through the picker once', async () => {
    const request = vi.fn(async (url: string) => new Response(JSON.stringify({
      success: true,
      data: url === '/api/admin/photos' ? { photos: [], more: false } : { url: '/api/images/products/drop.jpg' },
    })));
    vi.stubGlobal('fetch', request);
    mount(<Picker initial={[originalPhoto]} />);
    await act(async () => button(box, 'Photos on this site').click());
    const dialog = box.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    await act(async () => drop(dialog, new File(['image'], 'drop.jpg', { type: 'image/jpeg' })));
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/admin/photos', '/api/admin/upload']);
    expect(dialog.textContent).toContain('Selected');
    expect(box.querySelector('img[alt="Photo 2"]')).not.toBeNull();
  });

  it('hides upload actions at the limit and ignores another drop until a photo is removed', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    mount(<Picker initial={[originalPhoto]} max={1} />);
    expect(box.querySelector(':scope > div > p')?.textContent).toContain('Remove one to add another.');
    expect(box.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
    await act(async () => drop(box.firstElementChild as HTMLElement, new File(['image'], 'more.jpg', { type: 'image/jpeg' })));
    expect(request).not.toHaveBeenCalled();
    vi.stubGlobal('confirm', () => true);
    act(() => box.querySelector<HTMLButtonElement>('[aria-label="Remove photo 1"]')!.click());
    expect(button(box, 'Choose photos').disabled).toBe(false);
  });
});

describe('One short screen', () => {
  it('asks the few things that matter in order and folds the rest under More choices', () => {
    mount(<PieceForm menus={menus} piece={piece()} />);
    const more = box.querySelector<HTMLDetailsElement>('#pf-more')!;
    expect(more.open).toBe(false);
    const order = ['#pf-photo', '#pf-name', '#pf-price', '#pf-made', '#pf-lead', '#pf-story', '#pf-group', '#pf-more'].map(id => box.querySelector(id)!);
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order.slice(0, -1).some(field => more.contains(field))).toBe(false);
    for (const id of ['#pf-name2', '#pf-material', '#pf-care', '#pf-short', '#pf-menu']) expect(more.querySelector(id)).not.toBeNull();
  });

  const savedExtras: [Partial<Piece>, string, string, string, string][] = [
    [{ finishes: [{ name: 'Ivory', hex: '#E9E1D0' }] }, 'Finish', 'Ivory', '[aria-label="Finish 1 name"]', 'Ivory'],
    [{ sizes: [{ label: 'Large', priceDelta: 0 }] }, 'Size', 'Large', '[aria-label="Size 1 name"]', 'Large'],
    [{ optionNames: { first: 'Scent', second: '' } }, 'Scent', 'Not set', '#pf-name1', 'Scent'],
    [{ personalization: { label: 'Initials', maxLength: 12, price: 0 } }, 'A name on it, what it is made of, how to look after it', 'Name or words on it', '#pf-plabel', 'Initials'],
    [{ material: 'Matte PLA' }, 'A name on it, what it is made of, how to look after it', 'What it is made of', '#pf-material', 'Matte PLA'],
    [{ care: 'Dust it' }, 'A name on it, what it is made of, how to look after it', 'How to look after it', '#pf-care', 'Dust it'],
  ];
  it.each(savedExtras)('summarizes and opens saved extras %#', (over, label, note, selector, value) => {
    mount(<PieceForm menus={menus} piece={piece(over)} />);
    openMore();
    const extras = box.querySelector('[aria-label="Extra options"]')!;
    expect(button(extras, label, false).textContent).toContain(note);
    click(extras, label, false);
    expect(field(selector).value).toBe(value);
    expect(field(selector).closest('[hidden]')).toBeNull();
  });
});

describe('Fix grammar', () => {
  it('omits grammar and AI writing controls when AI is unavailable', () => {
    mount(<PieceForm menus={menus} piece={piece()} />);
    expect(box.textContent).not.toContain('Fix grammar');
    expect(box.textContent).not.toContain('AI writing is off');
    expect(box.textContent).not.toContain('Write with AI');
  });

  it('checks the description and lets the maker undo the proposed wording', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: { text: 'A delicate lattice.' } })));
    vi.stubGlobal('fetch', request);
    mount(<PieceForm menus={menus} piece={piece()} aiCredits={{ left: 5, limit: 10 }} />);
    const description = openMore();
    expect(button(description, 'Write with AI').disabled).toBe(false);
    await act(async () => {
      button(description, 'Fix grammar').click();
    });
    expect(request.mock.calls[0][0]).toBe('/api/admin/ai/grammar');
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ field: 'product', text: 'A lattice.' });
    expect(field('#pf-story').value).toBe('A delicate lattice.');
    expect(unloadWarns()).toBe(true);
    click(description, 'Undo grammar changes');
    expect(field('#pf-story').value).toBe('A lattice.');
    expect(unloadWarns()).toBe(false);
  });
});

describe('First buyer choice', () => {
  it('asks before adding choices and shows the display controls once the choice has a name', () => {
    mount(<PieceForm menus={menus} piece={piece()} />);
    openExtra('Let buyers pick a color or scent');
    const choices = box.querySelector('[aria-labelledby="sec-finishes"]')!;
    expect(choices.textContent).toContain('Give buyers a choice');
    expect(choices.textContent).not.toContain('Shown as');
    click(choices, 'Add a buyer choice');
    expect(field('#pf-name1').value).toBe('');
    expect(choices.textContent).not.toContain('Color dots');
    fill('#pf-name1', 'Finish');
    expect(choices.textContent).toContain('Shown as');
    expect(choices.textContent).toContain('Color dots');
    click(choices, 'Ivory');
    expect(field('[aria-label="Finish 1 name"]').value).toBe('Ivory');
  });

  it('keeps the controls when a saved option uses the default choice name', () => {
    mount(<PieceForm menus={menus} piece={piece({ finishes: [{ name: 'Ivory', hex: '#E9E1D0' }] })} />);
    openExtra('Finish');
    expect(field('#pf-name1').value).toBe('');
    expect(field('[aria-label="Finish 1 name"]').value).toBe('Ivory');
    expect(box.querySelector('[aria-labelledby="sec-finishes"]')!.textContent).toContain('Shown as');
  });
});
