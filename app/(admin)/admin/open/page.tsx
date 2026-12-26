import { redirect } from 'next/navigation';
import OpenMySite from '@/components/admin-ui/OpenMySite';
import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { canAskToOpen, openRequestMode } from '@/lib/open-site';
import { isTrial } from '@/lib/preview';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Let everyone see your site' };

// The end of the first steps: who can see the site now, and the one press that gets it opened.
export default async function OpenMySitePage() {
  const db = getD1();
  if (canAskToOpen()) return <OpenMySite siteName={site().name} initial={await openRequestMode(db).catch(() => 'direct' as const)} />;
  // A finished site has its own switch (components/admin-ui/GoLiveCard.tsx).
  if (!isTrial() && !(await getShopStatus(db)).live) redirect('/admin/settings#launch');
  return <OpenMySite siteName={site().name} initial="open" />;
}
