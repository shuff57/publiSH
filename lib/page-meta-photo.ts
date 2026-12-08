// The first photo on a page, for share previews and the editor's Checks. No server imports: the
// editor runs it in the browser.
import type { PageDoc } from './builder/types';

/** The first photo a visitor sees on the page (visible sections, in order), or ''. */
export function firstPhoto(doc: PageDoc): string {
  for (const sec of doc.sections) {
    if (sec.hidden) continue;
    for (const v of Object.values(sec.content)) {
      if (Array.isArray(v)) {
        const item = v.find((it) => typeof it.image === 'string' && it.image);
        if (item) return item.image as string;
      }
    }
    for (const key of ['image', 'cover']) {
      const v = sec.content[key];
      if (typeof v === 'string' && v) return v;
    }
  }
  return '';
}
