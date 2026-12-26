/** The words after Publish: that the page is live, where, and what is left. Kept apart so a test can read them. */
import { ownDomainHost } from '@/lib/site-domain';

/** The page's public address: the site's address plus the page path ("example.com/maker"), or null when the site's address is not known. */
export function liveUrl(origin: string | undefined, path: string): string | null {
  if (!origin) return null;
  try {
    return new URL(path || '/', origin).toString();
  } catch {
    return null;
  }
}

/** The same address as a person would say it: no "https://" and no lone trailing slash. */
export function liveAddress(url: string | null): string {
  return url ? url.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
}

/**
 * The address the strip after Publish names: liveAddress when the site is at its own domain, else '' so it reads
 * "Home is live." (a workers.dev or lefthanddev address is ours, not the owner's). View live page keeps the full URL.
 */
export function shownAddress(url: string | null): string {
  return url && ownDomainHost(url) ? liveAddress(url) : '';
}

export function fixesLeftNote(fixes: number): string {
  return fixes <= 0 ? '' : `${fixes === 1 ? '1 thing' : `${fixes} things`} still to fix.`;
}

/** The secondary button on the strip after Publish: "Fix 1 thing", "Fix 2 things" ('' when nothing is left). */
export function fixButtonLabel(fixes: number): string {
  return fixes <= 0 ? '' : `Fix ${fixes === 1 ? '1 thing' : `${fixes} things`}`;
}

/**
 * "Published. Home is live at example.com. <note>": the line on the strip under the top bar after Publish. What is
 * left to fix is the strip's own button (fixButtonLabel), so it is not repeated here.
 */
export function publishedMessage(opts: { page?: string; address: string; note?: string; lead?: string }): string {
  const what = opts.page ? `${opts.page} is live` : 'Your page is live';
  return [
    opts.lead ?? 'Published.',
    opts.address ? `${what} at ${opts.address}.` : `${what}.`,
    opts.note,
  ].filter(Boolean).join(' ');
}
