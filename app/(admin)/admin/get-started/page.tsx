import { getD1 } from '@/lib/db';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { site } from '@/lib/site';
import { getProfile } from '@/lib/site-profile';
import { getChecklist } from '@/lib/site-profile-checklist';
import GetStarted from '@/components/admin-ui/GetStarted';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Get started' };

// Get started: the checklist and questionnaire for a new site (lib/site-profile.ts). In the admin menu
// on open previews; the address works on any site.
export default async function GetStartedPage() {
  const db = getD1();
  const stored = await getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://'));
  const checklist = await getChecklist(db, stored);
  return <GetStarted initial={stored.profile} submittedAt={stored.submittedAt} checklist={checklist} siteName={site().name} />;
}
