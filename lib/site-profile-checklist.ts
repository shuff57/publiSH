// The "Get started" checklist in a new site's preview admin (decided 2026-12-08): steps worked out from the
// client's answers (lib/site-profile.ts), the Home page and its Checks. Two ticks the client sets themselves
// (looked at it on a phone, read the privacy policy) because they cannot be detected. Added 2026-12-09, on
// the owner's pick: a search step (description, share picture, findable) and a "switching on" step, both
// ticked from the site's real settings rather than by hand; the owner's board shows how far each client is
// (app/api/publish/progress).
import { getPageState, getPageShare } from './builder/store';
import { pageChecks } from '@/components/site-sections/checks';
import { profileProgress, type StoredProfile } from './site-profile';
import { getShopStatus } from './go-live';
import { isOpenPreview, isTrial } from './preview';
import { openToSearch } from './sitemap';
import { site } from './site';
import { hasStripeKeys } from './stripe';

export interface ChecklistItem {
  label: string;
  done: boolean;
  /** Where to do it. */
  href?: string;
  /** A tick the client sets on Get started (SiteProfile key). */
  tick?: 'phoneChecked' | 'policyChecked';
}

export interface ChecklistStep {
  id: 'about' | 'photos' | 'pages' | 'search' | 'launch' | 'golive';
  title: string;
  items: ChecklistItem[];
  done: boolean;
}

export async function getChecklist(db: D1Database, stored: StoredProfile): Promise<ChecklistStep[]> {
  const p = stored.profile;
  const { answered, total } = profileProgress(p);
  const home = await getPageState(db, 'home').catch(() => null);
  const homeDoc = home?.published ?? null;
  const fixes = homeDoc ? pageChecks(homeDoc).filter((c) => c.level === 'fix').length : null;
  const share = await getPageShare(db, 'home');
  const metaChecks = homeDoc ? pageChecks(homeDoc, { description: share.description, shareImage: share.shareImage, openSettings: () => {} }) : [];
  const findable = await openToSearch(db).catch(() => false);
  const cfg = site();
  const steps: Omit<ChecklistStep, 'done'>[] = [
    {
      id: 'about',
      title: 'Tell us about your business',
      items: [
        { label: `Answer the questions (${answered} of ${total})`, done: answered === total, href: '#questions' },
        { label: 'Press “I’m done” so we know', done: !!stored.submittedAt, href: '#questions' },
      ],
    },
    {
      id: 'photos',
      title: 'Add photos and your logo',
      items: [
        { label: 'Your logo', done: !!p.logo, href: '#look' },
        { label: `At least 3 photos (${p.photos.length} so far)`, done: p.photos.length >= 3, href: '#look' },
      ],
    },
    {
      id: 'pages',
      title: 'Check your pages',
      items: [
        { label: 'Your Home page is published', done: !!homeDoc, href: '/admin/pages/home' },
        {
          label: fixes === null ? 'Nothing to fix in Checks' : fixes === 0 ? 'Nothing to fix in Checks' : `${fixes} ${fixes === 1 ? 'thing' : 'things'} to fix in Checks`,
          done: fixes === 0,
          href: '/admin/pages/home?panel=checks',
        },
        { label: 'I looked at my pages on a phone', done: p.phoneChecked, tick: 'phoneChecked' },
      ],
    },
    {
      id: 'search',
      title: 'Be found on search',
      items: [
        { label: 'A search description on your Home page', done: !!homeDoc && !metaChecks.some((c) => c.id === 'description'), href: '/admin/pages/home' },
        { label: 'A share picture for Home (shown when the link is shared)', done: !!homeDoc && !metaChecks.some((c) => c.id === 'share'), href: '/admin/pages/home' },
        { label: 'Search engines can find your site (this starts with your free months or launch)', done: findable },
      ],
    },
    {
      id: 'launch',
      title: 'Ready to launch',
      items: [
        { label: 'Your email or phone for customers', done: !!(p.email || p.phone), href: '#launch' },
        { label: 'The web address you want (your domain)', done: !!p.domain, href: '#launch' },
        { label: 'I read the privacy policy for my kind of business', done: p.policyChecked, tick: 'policyChecked', href: '/privacy' },
      ],
    },
  ];
  // What we connect with them. Ticked from the real settings, so it is true the moment it is done.
  const live = isTrial() || (!isOpenPreview() && (await getShopStatus(db)).live);
  const shop = cfg.businessKind === 'shops' && !cfg.orderBy && !cfg.noShop;
  steps.push({
    id: 'golive',
    title: 'Switching on',
    items: [
      { label: 'Your contact form is connected', done: !!cfg.contactForm },
      ...(shop ? [{ label: 'Payments are connected (Stripe)', done: hasStripeKeys() }] : []),
      { label: 'Your own web address is connected', done: !new URL(cfg.legal.siteUrl).hostname.endsWith('.workers.dev') },
      { label: 'Your site is switched on for visitors', done: live },
    ],
  });
  return steps.map((st) => ({ ...st, done: st.items.every((i) => i.done) }));
}
