import { DownloadSimple } from '@phosphor-icons/react/dist/ssr';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/** Admin → Settings: the owner can take their site with them. Plain links, so it works without scripts. */
export default function ExportCard() {
  return (
    <section className={ui.section} aria-labelledby="st-export">
      <h2 id="st-export" className={ui.sectionTitle}>Take your site with you</h2>
      <ul className={ui.rows}>
        <li className={ui.row}>
          <a href="/api/admin/export" download className={ui.rowLink}>
            <span className={ui.rowText}>
              <span className={ui.rowName}>Download my site</span>
              <span className={ui.rowMeta}>A zip with your pages, look, menus, products and every photo. Your own copy to keep.</span>
            </span>
          </a>
          <DownloadSimple size={16} aria-hidden="true" />
        </li>
        <li className={ui.row}>
          <a href="/api/admin/export/customers" download className={ui.rowLink}>
            <span className={ui.rowText}>
              <span className={ui.rowName}>Customers and orders (CSV)</span>
              <span className={ui.rowMeta}>Opens in a spreadsheet. It has your customers&apos; personal details, so keep it private.</span>
            </span>
          </a>
          <DownloadSimple size={16} aria-hidden="true" />
        </li>
      </ul>
    </section>
  );
}
