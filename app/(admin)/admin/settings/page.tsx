import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import SettingsForm from '@/components/admin-ui/SettingsForm';
import AdminPasswordGate from '@/components/admin-ui/AdminPasswordGate';
import GoLiveCard from '@/components/admin-ui/GoLiveCard';
import { getShopStatus, goLiveProblems } from '@/lib/go-live';
import TaxCard from '@/components/admin-ui/TaxCard';
import ExportCard from '@/components/admin-ui/ExportCard';
import { getTaxSettings } from '@/lib/tax';
import SocialLinksCard from '@/components/admin-ui/SocialLinksCard';
import { getSocialLinks, resetSocialCache } from '@/lib/social-links';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  resetSocialCache();
  const social = await getSocialLinks(getD1());
  return (
    <>
      <SettingsForm
        settings={await getSettings(getD1())}
        top={<GoLiveCard status={await getShopStatus(getD1())} problems={goLiveProblems()} />}
      />
      <AdminPasswordGate />
      {/* Below the password form, which pulls itself up under the settings save bar. */}
      <div className={ui.form} style={{ marginTop: 20 }}>
        <TaxCard tax={await getTaxSettings(getD1())} />
        <SocialLinksCard links={social.links} saved={social.saved} />
        <section className={ui.section} aria-labelledby="st-pages">
          <h2 id="st-pages" className={ui.sectionTitle}>Your pages</h2>
          <ul className={ui.rows}>
            <li className={ui.row}>
              <Link href="/admin/pages" className={ui.rowLink}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>Pages</span>
                  <span className={ui.rowMeta}>Home and maker page: sections, words, photos and layout</span>
                </span>
              </Link>
              <CaretRight size={16} aria-hidden="true" />
            </li>
            <li className={ui.row}>
              <Link href="/admin/help" className={ui.rowLink}>
                <span className={ui.rowText}>
                  <span className={ui.rowName}>Help</span>
                  <span className={ui.rowMeta}>How to run the shop: orders, pickup, refunds, custom prints</span>
                </span>
              </Link>
              <CaretRight size={16} aria-hidden="true" />
            </li>
          </ul>
        </section>
        <ExportCard />
      </div>
    </>
  );
}
