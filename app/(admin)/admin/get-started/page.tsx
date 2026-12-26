import { getD1 } from '@/lib/db';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { site } from '@/lib/site';
import { getProfile } from '@/lib/site-profile';
import { getChecklist } from '@/lib/site-profile-checklist';
import { phraseBoxes } from '@/lib/seo-phrase-boxes';
import { readTour } from '@/lib/make-it-yours-data';
import GetStarted from '@/components/admin-ui/GetStarted';
import GetStartedSwitch from '@/components/admin-ui/MakeItYours';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Get started' };

// Get started: the checklist and questionnaire for a new site (lib/site-profile.ts). In the admin menu
// on open previews; the address works on any site. Once the owner has built the first version, it opens on
// "Make it yours" (lib/make-it-yours.ts); ?setup=1 opens the answers instead.
export default async function GetStartedPage({ searchParams }: { searchParams?: Promise<{ setup?: string }> }) {
  const db = getD1();
  const stored = await getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://'));
  if (stored.failed) return <p role="alert">We couldn’t load your answers. Reload this page to try again.</p>;
  const setup = (await searchParams)?.setup === '1';
  const tour = await readTour(db, stored.profile);
  // The checklist can process due publications. Do not load it just to show the tour.
  if (tour && !setup) return <GetStartedSwitch key="tour" tour={tour} setup={false}>{null}</GetStartedSwitch>;
  const [checklist, boxes] = await Promise.all([getChecklist(db, stored), phraseBoxes()]);
  const live = checklist.find(step => step.id === 'golive')?.items.at(-1)?.done ?? false;
  return (
    <GetStartedSwitch key={setup ? 'setup' : 'tour'} tour={tour} setup={setup}>
      <GetStarted live={live} phraseBoxes={boxes} initial={stored.profile} submittedAt={stored.submittedAt} checklist={checklist} siteName={site().name} />
    </GetStartedSwitch>
  );
}
