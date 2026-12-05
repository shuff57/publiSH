import { getD1 } from '@/lib/db';
import { DEFAULT_THEME, getSiteTheme, resetThemeCache } from '@/lib/site-theme';
import SiteStyleForm from '@/components/admin-ui/SiteStyleForm';

export const metadata = { title: 'Site style' };
export const dynamic = 'force-dynamic';

export default async function SiteStylePage() {
  resetThemeCache();
  const saved = await getSiteTheme(getD1());
  return <SiteStyleForm saved={saved ?? DEFAULT_THEME} isOriginal={!saved} />;
}
