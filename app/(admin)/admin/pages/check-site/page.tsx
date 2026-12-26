import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import Link from 'next/link';
import { aiReady } from '@/lib/ai/client';
import { getCredits } from '@/lib/ai/credits';
import { getD1 } from '@/lib/db';
import { readSiteCheck } from '@/lib/site-check';
import SiteCheckReport from '@/components/admin-ui/SiteCheckReport';
import ui from '../../admin-ui.module.css';

export const metadata = { title: 'Check site' };
export const dynamic = 'force-dynamic';

export default async function CheckSitePage() {
  const db = getD1();
  const [report, credits] = await Promise.all([
    readSiteCheck(db).catch((error: unknown) => {
      console.error('[site-check] could not read pages', error);
      return null;
    }),
    aiReady() ? getCredits(db).catch(() => null) : null,
  ]);

  return (
    <div className={ui.form}>
      <div>
        <Link href="/admin/pages" className={ui.back}><ArrowLeft size={14} aria-hidden="true" /> Pages</Link>
        <h1 className={ui.title}>Check site</h1>
        <p className={ui.sub}>Review the main pages and your published pages for layout problems, broken links and inconsistent business details.</p>
      </div>
      {report ? <SiteCheckReport {...report} ai={!!credits && credits.limit > 0} /> : (
        <section className={ui.section} aria-labelledby="site-check-error">
          <h2 id="site-check-error" className={ui.sectionTitle}>The site couldn’t be checked</h2>
          <p className={ui.help}>Reload this page to try again.</p>
        </section>
      )}
    </div>
  );
}
