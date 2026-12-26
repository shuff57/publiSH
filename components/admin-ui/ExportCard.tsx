import { DownloadSimple } from '@phosphor-icons/react/dist/ssr';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import StaticExport from './StaticExport';

/** Admin → Settings: the owner can take their site with them: as a website, and as data (plain links). */
export default function ExportCard() {
  return (
    <section className={ui.section} aria-labelledby="st-export">
      <h2 id="st-export" className={ui.sectionTitle}>Take your site with you</h2>
      <ul className={ui.rows}>
        <StaticExport />
        <li className={ui.row}>
          <a href="/api/admin/export" download className={ui.rowLink}>
            <span className={ui.rowText}>
              <span className={ui.rowName}>Download my content</span>
              <span className={ui.rowMeta}>The same site as data: a zip with your pages, look, menus, products and every photo, to keep or move.</span>
            </span>
          </a>
          <DownloadSimple size={16} aria-hidden="true" />
        </li>
        <li className={ui.row}>
          <a href="/api/admin/export/customers" download className={ui.rowLink}>
            <span className={ui.rowText}>
              <span className={ui.rowName} style={{ whiteSpace: 'normal' }}>Customers and orders (CSV)</span>
              <span className={ui.rowMeta}>Opens in a spreadsheet. It has your customers&apos; personal details, so keep it private.</span>
            </span>
          </a>
          <DownloadSimple size={16} aria-hidden="true" />
        </li>
      </ul>
    </section>
  );
}
