// Two homes on an open preview (SiteConfig.previewHomes): the client flips between the home page and another
// layout kept as a page of its own, and picks one before launch. The choice is a cookie that only the home
// page reads, and only while the site is an open preview that is not a trial. A trial or a live site always
// shows its real home, whatever cookie a visitor still holds.
import { isOpenPreview, isTrial } from './preview';
import type { PreviewHomes } from './sites';
import { PREVIEW_HOME_ALT } from './preview-home-cookie';

export { PREVIEW_HOME_ALT, PREVIEW_HOME_COOKIE } from './preview-home-cookie';

type Env = Record<string, string | undefined>;


/** The switch's labels and the other home's address, when this site shows a switch here. */
export function previewHomes(s: { previewHomes?: PreviewHomes }, env: Env = process.env as Env): PreviewHomes | null {
  return s.previewHomes && isOpenPreview(env) && !isTrial(env) ? s.previewHomes : null;
}

/** The other home's address when the visitor asked for it here; null: the real home. */
export function previewAltSlug(s: { previewHomes?: PreviewHomes }, cookie: string | undefined, env: Env = process.env as Env): string | null {
  const homes = previewHomes(s, env);
  return homes && cookie === PREVIEW_HOME_ALT ? homes.altSlug : null;
}
