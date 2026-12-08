// The "Get started" checklist in a new site's preview admin (decided 2026-12-08): four steps, worked out
// from the client's answers (lib/site-profile.ts), the Home page and its Checks. Two ticks the client sets
// themselves (looked at it on a phone, read the privacy policy) because they cannot be detected.
import { getPageState } from './builder/store';
import { pageChecks } from '@/components/site-sections/checks';
import { profileProgress, type StoredProfile } from './site-profile';

export interface ChecklistItem {
  label: string;
  done: boolean;
  /** Where to do it. */
  href?: string;
  /** A tick the client sets on Get started (SiteProfile key). */
  tick?: 'phoneChecked' | 'policyChecked';
}

export interface ChecklistStep {
  id: 'about' | 'photos' | 'pages' | 'launch';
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
      id: 'launch',
      title: 'Ready to launch',
      items: [
        { label: 'Your email or phone for customers', done: !!(p.email || p.phone), href: '#launch' },
        { label: 'The web address you want (your domain)', done: !!p.domain, href: '#launch' },
        { label: 'I read the privacy policy for my kind of business', done: p.policyChecked, tick: 'policyChecked', href: '/privacy' },
      ],
    },
  ];
  return steps.map((st) => ({ ...st, done: st.items.every((i) => i.done) }));
}
