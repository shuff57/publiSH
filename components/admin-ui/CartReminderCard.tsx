import ServiceEmailCard from './ServiceEmailCard';
import { fallbackServiceEmail, forAdmin, getServiceEmail, type ServiceEmail } from '@/lib/service-emails';
import { hasMailingAddress } from '@/lib/email/templates/_layout';
import { site } from '@/lib/site';
import { cartRemindersHere } from '@/lib/cart-reminders';
import styles from '@/app/(admin)/admin/contacts/contacts.module.css';

/** What the cart reminder's card shows: its settings and a line (no postal address yet, or how many went lately). */
export async function cartReminderCard(db: D1Database): Promise<{ initial: ServiceEmail; note?: string }> {
  const e = await getServiceEmail(db, 'cart_reminder', site().name).catch(() => fallbackServiceEmail('cart_reminder', site().name));
  const sent = await db
    .prepare(`SELECT COUNT(*) AS n FROM email_log WHERE kind = 'cart_reminder' AND success = 1 AND created_at >= datetime('now', '-30 days')`)
    .first<{ n: number }>()
    .catch(() => null);
  // Built to the commercial email rules: a postal address in the footer, or nothing is sent.
  const note = !cartRemindersHere()
    ? 'Cart reminders can’t run on this site yet: it needs its hourly job switched on. Ask us.'
    : !hasMailingAddress()
    ? 'Add your business’s postal address in Settings first: every reminder must show it, so none go out until it’s there.'
    : e.enabled
      ? `${sent?.n ?? 0} sent in the last 30 days.`
      : undefined;
  return { initial: forAdmin(e), ...(note ? { note } : {}) };
}

/**
 * Admin → Orders (or → Classes on a site without a shop): the cart reminder's switch (lib/cart-reminders.ts), folded
 * away until wanted, open while it is on. The page loads its data (cartReminderCard).
 */
export default function CartReminderCard({ initial, note }: { initial: ServiceEmail; note?: string }) {
  return (
    <details className={styles.autoreply} open={initial.enabled || undefined}>
      <summary>Cart reminder: {initial.enabled ? 'on' : 'off'}</summary>
      <ServiceEmailCard initial={initial} note={note} />
    </details>
  );
}
