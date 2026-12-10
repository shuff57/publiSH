// Two homes on an open preview (SiteConfig.previewHomes, lib/preview-home.ts): the switch shows, and the cookie
// is obeyed, only on an open preview that is not a trial. A live site or a trial always shows its real home.
import { describe, expect, it } from 'vitest';
import type { SiteConfig } from '@/lib/sites';
import { PREVIEW_HOME_ALT, previewAltSlug, previewHomes } from '@/lib/preview-home';
import { parseRuntimeSiteConfig } from '@/lib/site-config';
import { TEST_SITES } from './helpers/test-sites';

type Env = Parameters<typeof previewHomes>[1];
const open = { PREVIEW: 'open' } as Env;
const trial = { PREVIEW: 'open', TRIAL: 'live' } as Env;
const live = {} as Env;
const club: SiteConfig = TEST_SITES.testclub;

describe('previewHomes', () => {
  it('shows the switch only on an open preview that is not a trial', () => {
    expect(previewHomes(club, open)).toEqual(club.previewHomes);
    expect(previewHomes(club, trial)).toBeNull();
    expect(previewHomes(club, live)).toBeNull();
    expect(previewHomes(TEST_SITES.testdiner, open)).toBeNull();
  });

  it('obeys the cookie only on an open preview', () => {
    expect(previewAltSlug(club, PREVIEW_HOME_ALT, open)).toBe('home-classic');
    expect(previewAltSlug(club, undefined, open)).toBeNull();
    expect(previewAltSlug(club, 'something-else', open)).toBeNull();
    // A cookie left over from the preview does nothing once the site is a trial or live.
    expect(previewAltSlug(club, PREVIEW_HOME_ALT, trial)).toBeNull();
    expect(previewAltSlug(club, PREVIEW_HOME_ALT, live)).toBeNull();
    // A site without two homes ignores the cookie.
    expect(previewAltSlug(TEST_SITES.testdiner, PREVIEW_HOME_ALT, open)).toBeNull();
  });

  it('is checked in a runtime site config', () => {
    const base = JSON.parse(JSON.stringify(club)) as Record<string, unknown>;
    delete base.previousHosts;
    const parse = (previewHomes: unknown) => parseRuntimeSiteConfig(JSON.stringify({ ...base, key: 'tryout-z9', previewHomes }));
    expect(parse({ main: 'Farm', alt: 'Classic', altSlug: 'home-classic' }).previewHomes).toEqual({ main: 'Farm', alt: 'Classic', altSlug: 'home-classic' });
    expect(() => parse({ main: 'Farm', alt: 'Classic', altSlug: '../admin' })).toThrow(/altSlug/);
    expect(() => parse({ main: 'Farm', alt: 'Classic', altSlug: 'Home Classic' })).toThrow(/altSlug/);
    expect(() => parse({ main: 'Farm', alt: '', altSlug: 'home-classic' })).toThrow(/alt/);
    expect(() => parse({ main: 'A very long label for a switch', alt: 'Classic', altSlug: 'home-classic' })).toThrow(/20 characters/);
    expect(() => parse({ main: 'Farm', alt: 'Classic', altSlug: 'home-classic', href: 'x' })).toThrow(/unknown keys/);
    expect(() => parse(['Farm'])).toThrow(/object/);
  });
});
