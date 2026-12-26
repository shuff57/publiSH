import CopyButton from '@/components/owner/CopyButton';
import { FEED_NETWORKS, feedPath } from '@/lib/product-feeds';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Settings: the product feed addresses (lib/product-feeds.ts), each with where to paste it. Nothing to save:
 * the feeds follow the product list. `count`: pieces that go in now; `open`: whether the shop takes real orders, so
 * the feeds are filled (otherwise they are empty on purpose).
 */
export default function ProductFeedsCard({ origin, count, open, items }: { origin: string; count: number; open: boolean; items: [string, string] }) {
  const [one, many] = items;
  const n = `${count} ${count === 1 ? one : many}`;
  return (
    <section className={ui.section} aria-labelledby="pf-title">
      <h2 id="pf-title" className={ui.sectionTitle}>Product feeds</h2>
      <p className={ui.sectionHelp}>
        Show your {many} on Google, Pinterest, Facebook and Instagram for free. Paste an address into your own account there once, and that
        network checks it every day, so new {many}, prices and sold-out ones follow by themselves. A {one} goes in while it is shown, sits in the
        menu marked Current, and has a photo.
      </p>
      <p className={ui.help} role="status">
        {open
          ? `${n} ${count === 1 ? 'goes' : 'go'} in now.`
          : `The feeds stay empty until the shop is live (Go Live, at the top of this page). ${n} will go in then.`}
      </p>
      {FEED_NETWORKS.map((n) => {
        const url = `${origin}${feedPath(n.key)}`;
        const id = `pf-${n.key}`;
        return (
          <div key={n.key} className={ui.field}>
            <label htmlFor={id} className={ui.label}>{n.label}</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <input id={id} className={ui.input} style={{ flex: '1 1 260px', minWidth: 0 }} value={url} readOnly spellCheck={false} />
              <CopyButton text={url} targetId={id} className={ui.secondary}>Copy</CopyButton>
            </div>
            <p className={ui.help}>{n.where}</p>
          </div>
        );
      })}
    </section>
  );
}
