// "See it on my website" from the admin: it opens in the same tab, and the page the owner lands on has a bar with the way
// back (components/OwnerLook.tsx). Remembered in this tab only, so nobody else ever sees the bar.
const KEY = 'owner-look';
export interface OwnerLook {
  /** The admin page to go back to. */
  href: string;
  /** What that page is called: "my classes". */
  to: string;
}

export function startLook(look: OwnerLook): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(look));
  } catch {
    // Storage is off: the browser's own Back still works.
  }
}

export function readLook(): OwnerLook | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<OwnerLook> | null;
    return v && typeof v.href === 'string' && /^\/admin(?:[/?#]|$)/.test(v.href) && typeof v.to === 'string' && v.to ? { href: v.href, to: v.to.slice(0, 40) } : null;
  } catch {
    return null;
  }
}

/** The team has been asked to open the site: the bar says so, in this tab. */
const ASKED = 'open-asked';
export function noteAsked(): void {
  try {
    sessionStorage.setItem(ASKED, '1');
  } catch {
    // The admin still says it.
  }
}
/** The site says nobody is waiting for it (opened, or asked too long ago). */
export function forgetAsked(): void {
  try {
    sessionStorage.removeItem(ASKED);
  } catch {
    // Nothing was kept.
  }
}
export function hasAsked(): boolean {
  try {
    return sessionStorage.getItem(ASKED) === '1';
  } catch {
    return false;
  }
}

export function endLook(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
