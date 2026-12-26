import type { PageDoc, PageLogo } from './types';

/** One string per logo and the way it is drawn; '' for none. */
export const logoKey = (l: PageLogo | null | undefined) => (l ? `${l.src} ${l.height}${l.name ? ' name' : ''}` : '');

/** The page without a waiting logo. */
export function noLogo(d: PageDoc): PageDoc {
  if (d.logo === undefined && d.logoFrom === undefined) return d;
  const { logo: _logo, logoFrom: _from, ...rest } = d;
  void _logo;
  void _from;
  return rest;
}

/** Another version of the page's parts put into this draft: a new logo waiting in it is about the whole site, so it stays. */
export const withLogo = (next: PageDoc, draft: PageDoc): PageDoc =>
  draft.logo === undefined || next.logo !== undefined ? next : { ...next, logo: draft.logo, ...(draft.logoFrom === undefined ? {} : { logoFrom: draft.logoFrom }) };

/** The page once `sent` was published: the look and the logo that went out are the site's now. One chosen since then still waits, over that one. */
export function spent(d: PageDoc, sent: PageDoc): PageDoc {
  const doc = d.logo === undefined || sent.logo === undefined ? d : logoKey(d.logo) === logoKey(sent.logo) ? noLogo(d) : { ...d, logoFrom: logoKey(sent.logo) };
  if (!doc.look || JSON.stringify(doc.look) !== JSON.stringify(sent.look)) return doc;
  const { look: _look, ...rest } = doc;
  void _look;
  return rest;
}

/** Marks the answer to a Publish refused for that reason, so that trying again after it is a choice between the two. */
export const LOGO_CHANGED = 'logo-changed';

/** Whether the site's logo is another one than when this draft's was picked: the newer choice is the one on the site. */
export const logoIsOld = (d: PageDoc, live: PageLogo | null) =>
  d.logo !== undefined && d.logoFrom !== undefined && d.logoFrom !== logoKey(live) && logoKey(d.logo) !== logoKey(live);
