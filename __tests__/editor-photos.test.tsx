// The page editor's photo jobs (2026-12-18 UX audit): click a photo on the page → its picker opens in the
// panel; drop photos into "Photos on this site"; skeletons while it loads; the description box gets the
// cursor after a photo is chosen. Source-level and renderToStaticMarkup checks, because jsdom cannot start
// in this repo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import {
  FIELD_ATTR,
  OPEN_EVENT,
  PHOTOS_ONLY,
  PHOTO_MAX_BYTES,
  URL_ATTR,
  findPhotoField,
  isPhotoAddress,
  photoFor,
  pictureUnder,
  photoKey,
  photoValues,
  plainUploadError,
  refusal,
  requestPhotoOpen,
  tooBig,
} from '@/components/admin-ui/photo-request';
import { MAX_SIZE_BYTES } from '@/lib/r2';
import { SECTION_DEFS } from '@/components/site-sections/defs';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const canvas = read('components/builder/Canvas.tsx');
const editor = read('components/builder/Editor.tsx');
const picker = read('components/admin-ui/PhotoPicker.tsx');
const library = read('components/admin-ui/PhotoLibrary.tsx');
const libraryCss = read('components/admin-ui/PhotoLibrary.module.css');
const pageEditor = read('components/site-sections/PageEditor.tsx');

const HERO = '/api/images/products/page-home/1-hero.webp';
const GALLERY = {
  title: '',
  photos: [
    { image: '/api/images/products/g/a.jpg', alt: 'A', caption: '' },
    { image: '/api/images/products/g/b.jpg', alt: 'B', caption: '' },
    { image: '/api/images/products/g/a.jpg', alt: 'A again', caption: '' },
  ],
};

describe('1. A click on a photo on the page finds that photo in the section', () => {
  it('reads the saved address out of the address the page shows', () => {
    expect(photoKey(HERO)).toBe('products/page-home/1-hero.webp');
    expect(photoKey(`${HERO}?w=1200`)).toBe('products/page-home/1-hero.webp');
    // next/image wraps it: /_next/image?url=<encoded>&w=…&q=…
    expect(photoKey(`/_next/image?url=${encodeURIComponent(HERO)}&w=1200&q=75`)).toBe('products/page-home/1-hero.webp');
    expect(photoKey('https://cdn.example.test/products/mug/a%20b.jpg')).toBe('products/mug/a b.jpg');
    expect(photoKey('/images/team.jpg')).toBe('images/team.jpg');
  });

  it('lists a section\u2019s candidate addresses in the order written: no sentences, no videos', () => {
    // Single words and links are candidates too; only one that matches a shown picture ever counts (photoFor).
    expect(photoValues({ image: HERO, imageAlt: 'A hero photo', video: '/media/loop.mp4', primary: { label: 'Go', href: '/shop' } })).toEqual([HERO, 'Go', '/shop']);
    expect(photoValues(GALLERY).filter((v) => v.startsWith('/api/images/'))).toHaveLength(3);
    expect(isPhotoAddress('Our best photo of the shop.png is here')).toBe(false);
    expect(isPhotoAddress('/media/loop.mp4')).toBe(false);
    expect(isPhotoAddress('')).toBe(false);
  });

  it('maps the picture clicked to its field, even when a section holds several', () => {
    const hero = { image: HERO, imageAlt: 'x' };
    expect(photoFor(hero, `/_next/image?url=${encodeURIComponent(HERO)}&w=640&q=75`)).toEqual({ url: HERO, nth: 0 });
    expect(photoFor(GALLERY, '/api/images/products/g/b.jpg')).toEqual({ url: '/api/images/products/g/b.jpg', nth: 0 });
    // The same photo twice: the second picture on the page is the second field.
    expect(photoFor(GALLERY, '/api/images/products/g/a.jpg', 0)?.nth).toBe(0);
    expect(photoFor(GALLERY, '/api/images/products/g/a.jpg', 1)?.nth).toBe(1);
    // More pictures than fields (a repeat the page draws) never points past the last field.
    expect(photoFor(GALLERY, '/api/images/products/g/a.jpg', 5)?.nth).toBe(1);
  });

  it('finds template photos and outside addresses too, with or without a file extension', () => {
    // The site's own loader adds ?w= to what next/image shows (lib/image-loader.ts).
    expect(photoFor({ image: '/templates/photos/wood-shavings.webp' }, '/templates/photos/wood-shavings.webp?w=1200')).toEqual({ url: '/templates/photos/wood-shavings.webp', nth: 0 });
    expect(photoFor({ image: 'https://images.example.test/photo-1234?auto=format' }, 'https://images.example.test/photo-1234?w=640')?.nth).toBe(0);
    expect(photoFor({ image: '/api/images/other/abc' }, '/api/images/other/abc?w=828')?.url).toBe('/api/images/other/abc');
    // A word that is not on the page as a picture never matches.
    expect(photoFor({ title: 'wood', image: '/templates/photos/wood-shavings.webp' }, '/api/images/products/x.jpg')).toBeNull();
  });

  it('does nothing for a picture the section has no photo field for', () => {
    expect(photoFor({ title: 'Our mugs' }, '/api/images/products/mug/1.jpg')).toBeNull();
    expect(photoFor({ image: HERO }, '/api/images/products/other/9.jpg')).toBeNull();
    expect(photoFor({ image: HERO }, '')).toBeNull();
  });

  it('the hero and the gallery really do have a photo field with its description next to it', () => {
    const hero = SECTION_DEFS.hero.fields;
    expect(hero.some((f) => f.kind === 'image' && f.key === 'image')).toBe(true);
    expect(hero.some((f) => f.key === 'imageAlt')).toBe(true);
    const gallery = SECTION_DEFS.gallery.fields.find((f) => f.kind === 'list');
    expect(gallery && 'fields' in gallery && gallery.fields.map((f) => f.key)).toEqual(['image', 'alt', 'caption']);
  });
});

describe('1. The panel finds the field and opens its picker', () => {
  const field = (url: string, shown = true) => {
    const el = {
      getAttribute: (n: string) => (n === URL_ATTR ? url : ''),
      getClientRects: () => (shown ? [{}] : []),
      scrollIntoView: vi.fn(),
      dispatchEvent: vi.fn(),
      closest: () => null,
    };
    return el as unknown as HTMLElement & { scrollIntoView: ReturnType<typeof vi.fn>; dispatchEvent: ReturnType<typeof vi.fn> };
  };
  const root = (els: HTMLElement[]) => ({ querySelectorAll: (sel: string) => (sel === `[${FIELD_ATTR}]` ? els : []) }) as unknown as ParentNode;

  afterEach(() => vi.useRealTimers());

  it('takes the nth field holding that address, only those on screen', () => {
    const a = field('/x.jpg');
    const hidden = field('/x.jpg', false);
    const b = field('/x.jpg');
    const other = field('/y.jpg');
    const r = root([a, hidden, other, b]);
    expect(findPhotoField(r, { url: '/x.jpg', nth: 0 })).toBe(a);
    expect(findPhotoField(r, { url: '/x.jpg', nth: 1 })).toBe(b);
    expect(findPhotoField(r, { url: '/x.jpg', nth: 7 })).toBe(a);
    expect(findPhotoField(r, { url: '/none.jpg', nth: 0 })).toBeNull();
  });

  it('scrolls to the field and tells it to open', () => {
    const f = field(HERO);
    requestPhotoOpen({ id: 's1', url: HERO, nth: 0 }, root([f]));
    expect(f.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
    const sent = f.dispatchEvent.mock.calls[0][0] as Event;
    expect(sent.type).toBe(OPEN_EVENT);
  });

  it('waits a moment for a panel that is still opening, then gives up quietly', () => {
    vi.useFakeTimers();
    const late: HTMLElement[] = [];
    const f = field(HERO);
    requestPhotoOpen({ id: 's1', url: HERO, nth: 0 }, root(late));
    late.push(f);
    vi.advanceTimersByTime(60);
    expect(f.dispatchEvent).toHaveBeenCalledTimes(1);

    const none = root([]);
    const missing = vi.fn();
    requestPhotoOpen({ id: 's1', url: '/nothing.jpg', nth: 0 }, none, missing);
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    expect(missing).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('1. The page: click, Enter, drag', () => {
  it('posts the photo to the editor from a click on a picture', () => {
    expect(canvas).toContain("{ type: 'photo'; id: string; url: string; nth: number }");
    expect(canvas).toMatch(/if \(t instanceof HTMLImageElement\) return askFor\(t\)/);
    expect(canvas).toMatch(/post\(\{ type: 'photo', id: section\.id, \.\.\.hit \}\)/);
  });

  it('a click on what lies over the photo (a moving photo, a hero\u2019s copy) finds the picture beneath', () => {
    expect(canvas).toContain('document.elementsFromPoint(e.clientX, e.clientY)');
    expect(canvas).toMatch(/!t\.closest\('\[data-sid\]'\) \|\| t\.closest\(OWN_CLICK\)\) return;/);
    expect(canvas).toContain('pictureUnder(document.elementsFromPoint(e.clientX, e.clientY), t)');
    // Links, buttons, typed text and the section bar keep what they do.
    const own = /const OWN_CLICK = '([^']*)'/.exec(canvas)?.[1] ?? '';
    for (const part of ['a', 'button', 'input', 'textarea', '[contenteditable]', '[data-bar]']) expect(own.split(', ')).toContain(part);
  });

  it('a drag to reorder (or one just ended) never opens the picker', () => {
    expect(canvas).toContain('dragEndedAt.current = performance.now()');
    expect(canvas).toMatch(/drag\.current\) return;\s*\n\s*if \(performance\.now\(\) - dragEndedAt\.current < 200\) return;/);
  });

  it('a section with no photo field is left alone (photoFor returns null, nothing is posted)', () => {
    expect(canvas).toMatch(/const hit = photoFor\(section\.content, src, same\.indexOf\(img\)\);\s*\n\s*if \(hit\) post/);
  });

  it('Enter on a photo, or a link holding only a photo, does the same; text boxes and buttons keep Enter', () => {
    expect(canvas).toMatch(/e\.key !== 'Enter'/);
    expect(canvas).toContain('INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY');
    expect(canvas).toContain('t.isContentEditable');
    expect(canvas).toMatch(/!\(t\.textContent \?\? ''\)\.trim\(\) && t\.querySelectorAll\('img'\)\.length === 1/);
  });

  it('the editor opens the section (and the phone\u2019s Edit tab) and asks for the picker', () => {
    expect(editor).toContain("import { changedPhoto, requestPhotoOpen } from '@/components/admin-ui/photo-request'");
    expect(editor).toMatch(/m\?\.type === 'photo'[\s\S]{0,400}setSelected\(m\.id\);[\s\S]{0,120}setTab\(\(t\) => \(t === 'page' \? 'settings' : t\)\);[\s\S]{0,220}requestPhotoOpen\(m, document, \(\) => setSettingsOpen\(true\)\);/);
  });

  it('the panel\u2019s photo field in the page editor takes part', () => {
    expect(pageEditor).toMatch(/single onLibraryPick=\{onPick\} describeAfter \/>/);
  });
});

describe('1. PhotoPicker marks its field for the page', () => {
  const html = (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(PhotoPicker, { value: [HERO], onChange: () => {}, folder: 'page-home', single: true, ...props }));

  it('the editor\u2019s photo field carries its address; others (piece forms) do not', () => {
    const editorField = html({ describeAfter: true });
    expect(editorField).toContain(`${FIELD_ATTR}=""`);
    expect(editorField).toContain(`${URL_ATTR}="${HERO}"`);
    expect(html({})).not.toContain(FIELD_ATTR);
    expect(html({ describeAfter: true, value: [] })).not.toContain(FIELD_ATTR);
  });

  it('opens its dialog on the page\u2019s request', () => {
    expect(picker).toContain('el.addEventListener(OPEN_EVENT, open)');
    expect(picker).toContain('dialogRef.current?.open()');
    expect(library).toContain('useImperativeHandle(handle');
  });
});

describe('2. Drop photos in "Photos on this site"', () => {
  const markup = renderToStaticMarkup(createElement(PhotoPicker, { value: [HERO], onChange: () => {}, folder: 'page-home', describeAfter: true }));
  const one = renderToStaticMarkup(createElement(PhotoPicker, { value: [HERO], onChange: () => {}, folder: 'page-home', single: true, describeAfter: true }));

  it('one photo wanted: one plain button, still a drop target, and the title says what to do', () => {
    expect(one).toContain('>Choose a photo</h2>');
    expect(one).toContain('Choose a photo from this computer');
    expect(one).toContain('Choose or take a photo');
    expect(one).toContain('or drag a photo here');
    // One way out, in words.
    expect(one.slice(one.indexOf('<dialog'), one.indexOf('</dialog>'))).toContain('>Cancel</button>');
    expect(one).not.toContain('aria-label="Close"');
    expect(one).toContain('Take photo');
    expect(one).toContain('Photos on this site');
  });

  it('shows a dashed drop area with both texts, and still has the Choose and Take photo buttons', () => {
    expect(markup).toContain('Drop photos here or choose files');
    expect(markup).toContain('Choose photos');
    expect(markup).toContain('Take photo');
    expect(markup).toContain('Photos on this site');
    expect(libraryCss).toMatch(/\.drop \{[^}]*border: 1\.5px dashed/);
  });

  it('on touch and narrow screens the drop area reads "Choose photos"', () => {
    expect(libraryCss).toMatch(/\.dropTouch \{ display: none; \}/);
    expect(libraryCss).toMatch(/@media \(pointer: coarse\), \(max-width: 600px\) \{\s*\.dropFine, \.dropHint \{ display: none; \}\s*\.dropTouch \{ display: inline; \}/);
  });

  it('uploads through the picker\u2019s own upload (same compress, same route), several files when the field takes several', () => {
    expect(picker).toContain('onFiles={upload}');
    expect(picker).toContain("sendForm('/api/admin/upload'");
    expect(picker).toMatch(/async function upload\(files: FileList \| File\[\] \| null, report\?: \(e: DropEntry\) => void\): Promise<number>/);
    expect(picker).toContain('multiple={!single}');
    expect(library).toContain('multiple={!single}');
  });

  it('takes a drop anywhere on the dialog and never lets the browser open the file as a page', () => {
    expect(library).toMatch(/onDragOver=\{\(e\) => \{\s*if \(!hasFiles\(e\)\) return;\s*e\.preventDefault\(\);/);
    expect(library).toMatch(/onDrop=\{\(e\) => \{\s*if \(!hasFiles\(e\)\) return;\s*e\.preventDefault\(\);/);
  });

  it('shows each file uploading, then selected, or the reason it was refused', () => {
    expect(library).toContain("d.state === 'uploading' ? 'Uploading…' : d.state === 'done' ? 'Selected' : d.message");
    expect(picker).toContain("report?.({ id, name: file.name, state: 'uploading' })");
    expect(picker).toContain("report?.({ id, name: file.name, state: 'done' })");
    expect(picker).toContain("report?.({ id, name: file.name, state: 'error', message: msg })");
    // Files that do not fit are named, not dropped without a word.
    expect(picker).toContain('Only one photo goes here');
  });

  it('refuses in plain words, after the photo has been shrunk (a big photo is made small first)', () => {
    expect(PHOTOS_ONLY).toBe('Photos only: JPG, PNG, WebP');
    expect(tooBig()).toBe('That file is too big (max 5 MB)');
    expect(PHOTO_MAX_BYTES).toBe(MAX_SIZE_BYTES);
    expect(refusal({ type: 'image/jpeg', size: 1 })).toBeNull();
    expect(refusal({ type: 'image/png', size: 1 })).toBeNull();
    expect(refusal({ type: 'image/webp', size: 1 })).toBeNull();
    expect(refusal({ type: 'application/pdf', size: 1 })).toBe(PHOTOS_ONLY);
    expect(refusal({ type: 'image/gif', size: 1 })).toBe(PHOTOS_ONLY);
    expect(picker.indexOf('compressImage(file)')).toBeLessThan(picker.indexOf('refusal(small)'));
    expect(picker).toContain('small.size > PHOTO_MAX_BYTES ? tooBig()');
  });

  it('turns the server\u2019s own words into plain ones', () => {
    expect(plainUploadError('File too large: 9000000 bytes. Maximum: 5MB')).toBe('That file is too big (max 5 MB)');
    expect(plainUploadError('', 413)).toBe('That file is too big (max 5 MB)');
    expect(plainUploadError('Invalid file type: image/heic. Allowed: jpeg, png, webp')).toBe(PHOTOS_ONLY);
    expect(plainUploadError('Upload failed')).toBe('Upload failed');
    expect(picker).toContain('plainUploadError(json.error');
  });

  it('a single photo field closes the dialog after the new photo is selected', () => {
    expect(library).toMatch(/if \(single && sent > 0\) \{\s*setTimeout\(\(\) => \{\s*close\(\);\s*onChosen\?\.\(\);/);
  });
});

describe('3. "Loading photos…" no longer leaves an empty dialog', () => {
  const markup = renderToStaticMarkup(createElement(PhotoPicker, { value: [], onChange: () => {}, folder: 'page-home' }));

  it('one photo wanted: a line says it is looking, and the way to add one is already there', () => {
    const one = renderToStaticMarkup(createElement(PhotoPicker, { value: [], onChange: () => {}, folder: 'page-home', single: true }));
    expect(one).toContain('Looking for photos you already have…');
    expect(one.indexOf('Choose a photo from this computer')).toBeLessThan(one.indexOf('Looking for photos'));
    expect(one).not.toContain('skeleton');
  });

  it('shows placeholder tiles while the list loads, and the drop area is already there', () => {
    expect(markup).toContain('Loading photos…');
    expect((markup.match(/<span class="[^"]*skeleton_[^"]*"><\/span>/g) ?? []).length).toBe(8);
    expect(markup.indexOf('Drop photos here')).toBeLessThan(markup.indexOf('Loading photos…'));
    expect(libraryCss).toMatch(/\.skeleton \{[^}]*animation: skeletonPulse/);
    expect(libraryCss).toMatch(/prefers-reduced-motion: reduce\) \{ \.skeleton, \.skeletonLine \{ animation: none; \} \}/);
  });

  it('reopening shows the last list at once while a fresh one loads; a failed refresh keeps it', () => {
    expect(library).toContain('let cached');
    expect(library).toContain('setPhotos(cached?.photos ?? null)');
    expect(library).toContain('if (!cached) setError(');
    // A deleted photo drops the cache so it is never shown again.
    expect(library).toMatch(/if \(res\.ok && json\.success\) \{\s*cached = null;/);
  });
});

describe('4. After a photo is chosen, the cursor goes to its description box', () => {
  it('asks for the box after a library pick and after an upload, for the page editor\u2019s field only', () => {
    expect(library).toMatch(/onPick\(\[\{ url: p\.url, alt: p\.alt \}\]\);\s*close\(\);\s*onChosen\?\.\(\);/);
    expect(picker).toContain('onChosen={describe}');
    expect(picker).toMatch(/if \(describeAfter\) setTimeout\(\(\) => focusAltBox\(rootRef\.current\), 30\)/);
    expect(picker).toContain('if (sent > 0 && single && !report) describe();');
  });

  it('looks for a description or caption box after the photo, inside its own list item or group, never AI', () => {
    const src = read('components/admin-ui/photo-request.ts');
    expect(src).toContain("field.closest('fieldset') ?? field.closest('section')");
    expect(src).toContain('DOCUMENT_POSITION_FOLLOWING');
    expect(src).toContain('/(description|caption|alt\\b)/i');
    expect(src).not.toMatch(/\bai\b|\/api\/ai/i);
  });
});

describe('a click that lands on the section, not on the picture under it', () => {
  // The editor's frame and the section inside it both carry the section's id; the press keeps the pointer on the frame.
  const el = (tag: string, sid?: string, parent?: unknown) => {
    const e = { tagName: tag.toUpperCase(), sid, parent, getAttribute: (n: string) => (n === 'data-sid' ? sid ?? null : null) } as unknown as Element & { sid?: string; parent?: typeof e };
    (e as unknown as { closest: () => unknown }).closest = () => { let at: typeof e | undefined = e; while (at && !at.sid) at = at.parent; return at ?? null; };
    return e;
  };
  const frame = el('div', 'hero');
  const section = el('section', 'hero', frame);
  const img = el('img', undefined, section);
  it('finds the picture of the same section, whichever of the two holds it', () => {
    expect(pictureUnder([frame, img, section], frame)).toBe(img);
  });
  it('never one of another section, and nothing outside a section', () => {
    const other = el('img', undefined, el('section', 'other'));
    expect(pictureUnder([frame, other], frame)).toBeNull();
    expect(pictureUnder([el('img')], el('div'))).toBeNull();
  });
});

describe('a photo that did not get through', () => {
  it('is sent once more by itself after a dropped connection or a busy server, never after a refusal', async () => {
    const { sendTwice, NOT_THROUGH } = await import('@/components/admin-ui/photo-request');
    const answers = (...list: (number | Error)[]) => {
      let i = 0;
      const send = vi.fn(async () => {
        const a = list[i++];
        if (a instanceof Error) throw a;
        return new Response('{}', { status: a });
      });
      return send;
    };
    let send = answers(503, 200);
    expect((await sendTwice(send, 0)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    send = answers(new TypeError('Failed to fetch'), 200);
    expect((await sendTwice(send, 0)).status).toBe(200);
    send = answers(400, 200);
    expect((await sendTwice(send, 0)).status).toBe(400);
    expect(send).toHaveBeenCalledTimes(1);
    send = answers(new TypeError('a'), new TypeError('b'));
    await expect(sendTwice(send, 0)).rejects.toThrow('b');
    expect(NOT_THROUGH).toContain('Try again');
  });
});
