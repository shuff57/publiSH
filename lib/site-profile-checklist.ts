// The "Get started" checklist in a new site's preview admin (decided 2026-12-08): steps worked out from the
// client's answers (lib/site-profile.ts), the Home page and its Checks. Two ticks the client sets themselves
// (looked at it on a phone, read the privacy policy) because they cannot be detected. Added 2026-12-09, on
// the owner's pick: a search step (description, share picture, findable) and a "switching on" step, both
// ticked from the site's real settings rather than by hand; the owner's board shows how far each client is
// (app/api/publish/progress).
import { isDropStore } from './storefront';
import { getPageState, getPageShare } from './builder/store';
import { sharedForVisitors } from './shared-sections';
import { pageChecks } from '@/components/site-sections/checks';
import type { StoredProfile } from './site-profile';
import { getShopStatus } from './go-live';
import { launchPaymentProblems } from './payment-setup';
import { isOpenPreview, isTrial } from './preview';
import { openToSearch } from './sitemap';
import { site } from './site';

export interface ChecklistItem {
  label: string;
  done: boolean;
  /** Where to do it. */
  href?: string;
  picker?: 'logo' | 'photos';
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
  const home = await getPageState(db, 'home').catch(() => null);
  // With its shared sections' words in (lib/builder/shared.ts), as visitors see it.
  const homeDoc = home?.published ? await sharedForVisitors(db, home.published) : null;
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
        // Questions can be skipped. Notification is the handoff, while launch requirements
        // such as contact details and photos are checked by their own steps.
        { label: stored.submittedAt ? 'Team notified' : 'Review answers and notify the team', done: !!stored.submittedAt, href: '#review' },
      ],
    },
    {
      id: 'photos',
      title: 'Add photos and your logo',
      items: [
        { label: p.photos.length >= 3 ? 'Review photos' : `Add photos · ${p.photos.length} of 3`, done: p.photos.length >= 3, href: '#look', picker: 'photos' },
        { label: p.logo ? 'Review logo' : 'Add a logo', done: !!p.logo, href: '#look', picker: 'logo' },
      ],
    },
    {
      id: 'pages',
      title: 'Check your pages',
      items: [
        {
          label: homeDoc || !stored.submittedAt ? 'Your Home page is published' : 'Open home editor and review your answers',
          done: !!homeDoc,
          href: homeDoc || !stored.submittedAt ? '/admin/pages/home' : '/admin/pages/home?panel=answers',
        },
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
        { label: 'A search description on your Home page', done: !!homeDoc && !metaChecks.some((c) => c.id === 'description'), href: '/admin/pages/home?panel=settings' },
        { label: 'A share picture for Home (shown when the link is shared)', done: !!homeDoc && !metaChecks.some((c) => c.id === 'share'), href: '/admin/pages/home?panel=settings' },
        // Hiding Home from search (Page settings) keeps the site out of results however open it is.
        share.noindex
          ? { label: 'Search engines can find your site: your Home page is hidden from search (Page settings)', done: false, href: '/admin/pages/home' }
          : { label: 'Search engines can find your site (this starts with your free months or launch)', done: findable },
      ],
    },
    {
      id: 'launch',
      title: 'Check before launch',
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
    title: 'Open your site',
    items: [
      { label: 'Your contact form is connected', done: !!cfg.contactForm || isDropStore(cfg) },
      ...(shop ? [{ label: 'Payments (Stripe) · Check setup', done: (await launchPaymentProblems()).length === 0, href: '/admin/settings#launch' }] : []),
      { label: 'Your own web address is connected', done: !new URL(cfg.legal.siteUrl).hostname.endsWith('.workers.dev') },
      { label: 'Your site is open to everyone', done: live, ...(isOpenPreview() ? { href: '/admin/open' } : {}) },
    ],
  });
  return steps.map((st) => ({ ...st, done: st.items.every((i) => i.done) }));
}
