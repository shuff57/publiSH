// Photos the owner clicks on the page itself (components/builder/Canvas.tsx) and photos dropped into
// "Photos on this site" (PhotoLibrary.tsx): the plain helpers both sides share. No React in here, so
// the rules can be tested without a browser.

/** What the page tells the editor when a photo on it is clicked. */
export interface PhotoRequest {
  /** The section the photo is in. */
  id: string;
  /** The photo's address as saved in the section (the panel's field holds the same text). */
  url: string;
  /** Which one it is when the same address is used more than once in the section (0 = the first). */
  nth: number;
}

/** A panel's photo field carries these, so a click on the page can find its field. */
export const FIELD_ATTR = 'data-photo-field';
export const URL_ATTR = 'data-photo-url';
/** Fired on the field when the page asks for it to open its picker. */
export const OPEN_EVENT = 'photo:open';

// ── Which saved photo is this picture on the page? ──

/** A photo address without its host, query or hash, decoded: "/api/images/products/a b.jpg" → "products/a b.jpg". */
export function photoKey(src: string): string {
  let s = src.trim();
  // The page's own image address wraps the real one: /_next/image?url=%2Fapi%2Fimages%2F…&w=1200&q=75
  const wrapped = /[?&]url=([^&]+)/.exec(s);
  if (/\/_next\/image\b/.test(s) && wrapped) {
    try {
      s = decodeURIComponent(wrapped[1]);
    } catch {
      s = wrapped[1];
    }
  }
  s = s.split(/[?#]/)[0];
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep as written
  }
  const i = s.indexOf('/products/');
  if (i >= 0) return s.slice(i + 1);
  return s.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, '');
}

/** Every text value in a section's content that is a photo address, in the order they are written. */
export function photoValues(content: unknown, out: string[] = []): string[] {
  if (typeof content === 'string') {
    if (isPhotoAddress(content)) out.push(content);
  } else if (Array.isArray(content)) {
    for (const v of content) photoValues(v, out);
  } else if (content && typeof content === 'object') {
    for (const v of Object.values(content as Record<string, unknown>)) photoValues(v, out);
  }
  return out;
}

/**
 * A value that may be a picture's address: one word with no spaces, not a video. It is not required to look like
 * an image file (a template photo or an outside address may have no extension): a value only counts when it
 * matches a picture the page really shows (photoFor), so a stray word never opens anything.
 */
export function isPhotoAddress(v: string): boolean {
  if (!v || v.length > 600 || /\s/.test(v)) return false;
  return !/\.(mp4|webm|mov)(\?|#|$)/i.test(v);
}

/**
 * The photo a clicked picture is, among the photos a section holds: its saved address, and which one of
 * that address it is. Null when the section holds no such photo (a product card, a page's own logo).
 */
export function photoFor(content: unknown, shownSrc: string, sameBefore = 0): { url: string; nth: number } | null {
  const want = photoKey(shownSrc);
  if (!want) return null;
  const all = photoValues(content);
  const url = all.find((v) => photoKey(v) === want);
  if (!url) return null;
  // The same address on the page above this picture counts too: the 2nd gallery picture with it is nth 1.
  return { url, nth: Math.min(sameBefore, all.filter((v) => v === url).length - 1) };
}

// ── The panel side ──

const visible = (el: HTMLElement) => el.getClientRects().length > 0;

/** Open every closed fold around an element: a dialog opened inside a closed one has no size and freezes the page behind it. */
export function openFolds(el: Element): void {
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
}

/** The photo that is new between two versions of a field (one changed in place, none added or taken away); null when that is not what happened. */
export function changedPhoto(before: unknown, after: unknown): string | null {
  const a = photoValues(before);
  const b = photoValues(after);
  if (a.length !== b.length) return null;
  const changed = b.filter((v, i) => v !== a[i]);
  return changed.length === 1 && isPhotoFile(changed[0]) ? changed[0] : null;
}
const isPhotoFile = (v: string) => /\.(jpe?g|png|webp|gif|avif|svg)(\?|#|$)/i.test(v) || /\/(images|photos|products)\//.test(v);

/** The panel's photo field for a request: the nth one holding this address that is on screen. */
export function findPhotoField(root: ParentNode, req: Pick<PhotoRequest, 'url' | 'nth'>): HTMLElement | null {
  const fields = Array.from(root.querySelectorAll<HTMLElement>(`[${FIELD_ATTR}]`)).filter((el) => el.getAttribute(URL_ATTR) === req.url && visible(el));
  return fields[req.nth] ?? fields[0] ?? null;
}

/**
 * Scroll the panel to the photo's field and open its picker. The panel may still be opening (a phone
 * shows it only after a tab change, a new section renders after the selection arrives), so look again
 * for a moment. `missing` runs when the section turns out to have no such field.
 */
export function requestPhotoOpen(req: PhotoRequest, root: ParentNode = document, missing?: () => void, tries = 0): void {
  const el = findPhotoField(root, req);
  if (el) {
    openFolds(el);
    const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    el.dispatchEvent(new CustomEvent(OPEN_EVENT));
    return;
  }
  if (tries < 12) setTimeout(() => requestPhotoOpen(req, root, missing, tries + 1), 50);
  else missing?.();
}

/**
 * The topmost picture under a click that landed on something else of the same section. The section's name (data-sid) is
 * compared, not the element: the editor's own frame around a section carries it as well as the section inside it.
 */
export function pictureUnder(stack: Element[], pressed: Element): HTMLImageElement | null {
  const sid = (el: Element) => el.closest('[data-sid]')?.getAttribute('data-sid');
  const want = sid(pressed);
  return (want && stack.find((el): el is HTMLImageElement => el.tagName === 'IMG' && sid(el) === want)) || null;
}

// ── The description box ──

const ALT_LABEL = /(description|caption|alt\b)/i;

/**
 * The box for the photo's description (or caption) that goes with this photo field: the first
 * description/caption text box after it in the same list item, or in the same group of the panel.
 */
export function findAltBox(field: HTMLElement): HTMLInputElement | HTMLTextAreaElement | null {
  const scope = field.closest('fieldset') ?? field.closest('section') ?? field.parentElement;
  if (!scope) return null;
  for (const label of Array.from(scope.querySelectorAll<HTMLLabelElement>('label[for]'))) {
    if (!(field.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    if (!ALT_LABEL.test(label.textContent ?? '')) continue;
    const box = scope.ownerDocument.getElementById(label.htmlFor);
    if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) return box;
  }
  return null;
}

/** After a photo is chosen or uploaded, put the cursor in its description box (when it has one). */
export function focusAltBox(field: HTMLElement | null): boolean {
  const box = field ? findAltBox(field) : null;
  if (!box) return false;
  openFolds(box);
  box.focus();
  return true;
}

// ── Dropped files ──

/** Photos the site takes (lib/r2.ts ALLOWED_TYPES). */
export const PHOTO_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
/** The most one photo may weigh once shrunk (lib/r2.ts MAX_SIZE_BYTES). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTOS_ONLY = 'Photos only: JPG, PNG, WebP';
export const tooBig = (max = PHOTO_MAX_BYTES) => `That file is too big (max ${Math.round(max / 1024 / 1024)} MB)`;

/** Why a file is refused before it is sent, in plain words; null when it may go. */
export function refusal(file: { type: string; size: number }): string | null {
  return PHOTO_TYPES.includes(file.type) ? null : PHOTOS_ONLY;
}

/** The server's own words for a refusal (lib/r2.ts, a 413 from the body limit) in plain words. */
export function plainUploadError(message: string, status = 0): string {
  if (status === 413 || /too large|too big|exceeds|maximum/i.test(message)) return tooBig();
  if (/invalid file type|not allowed|unsupported/i.test(message)) return PHOTOS_ONLY;
  return message || 'Upload failed';
}

/** Said when a photo didn't arrive and no reason came back. */
export const NOT_THROUGH = 'It didn’t get through. Try again.';

/** Sends a photo, and once more by itself when the connection dropped or the server was busy: a person sees one upload. */
export async function sendTwice(send: () => Promise<Response>, wait = 1200, stopped = () => false): Promise<Response> {
  const first = await send().catch((e) => { if (stopped()) throw e; return null; });
  if (first && ![502, 503, 504].includes(first.status)) return first;
  await new Promise((r) => setTimeout(r, wait));
  return send();
}

/** Sends a form and says how much of it has gone (0 to 1), which `fetch` cannot. Fails the way `fetch` does. */
export function sendForm(url: string, form: FormData, gone: (part: number) => void, stop?: AbortSignal): Promise<Response> {
  if (typeof XMLHttpRequest === 'undefined') return fetch(url, { method: 'POST', body: form, signal: stop });
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total) gone(e.loaded / e.total); };
    x.onload = () => (x.status ? resolve(new Response(x.responseText, { status: x.status })) : reject(new TypeError('Failed to fetch')));
    x.onerror = x.onabort = x.ontimeout = () => reject(new TypeError('Failed to fetch'));
    if (stop?.aborted) return reject(new TypeError('Stopped'));
    stop?.addEventListener('abort', () => x.abort());
    x.send(form);
  });
}

/** The picture as text the page may show straight away (the site's rules allow data: pictures, not blob: ones). */
export function readPicture(file: File): Promise<string | undefined> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

/** One file's place in a drop: sent, done, or refused. */
export interface DropEntry {
  id: string;
  name: string;
  state: 'uploading' | 'done' | 'error';
  message?: string;
  /** The picture itself, once it is known to be one. */
  preview?: string;
  /** How much of it has gone, 0 to 1. */
  part?: number;
}
