import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site, siteTimeZone } from '@/lib/site';
import { formatPrice } from '@/lib/utils';
import { formatWhen } from '@/lib/zoned-time';
import { CLASS_PASSES_SELLABLE, getPassSettings, listPassTypes, passBalance, passFrozen, refundQuote, type PassRow } from '@/lib/class-passes';
import { passSize } from '@/lib/email/templates/class-pass';
import { PassActions, PassSettingsForm, PassTypeForm } from '@/components/admin-ui/ClassPasses';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import ui from '../../admin-ui.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Class passes' };

const STATUS: Record<string, string> = {
  pending_payment: 'Not paid yet',
  active: 'Active',
  refunding: 'Refund in progress',
  refunded: 'Refunded',
  cancelled: 'Never paid',
  closed: 'Closed',
};

// Admin → Classes → Passes (lib/class-passes.ts): sell packs of classes or time-limited passes, and look after the ones
// sold. Search by the holder's email or the code's last 4.
export default async function AdminClassPassesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  if (!site().classes) notFound();
  const db = getD1();
  const q = ((await searchParams).q ?? '').trim().toLowerCase().slice(0, 254);
  const [settings, types, classes] = await Promise.all([
    getPassSettings(db),
    listPassTypes(db, { all: true }),
    db
      .prepare(`SELECT id, name FROM classes WHERE kind = 'class' AND archived_at IS NULL ORDER BY name`)
      .all<{ id: number; name: string }>()
      .then((r) => r.results ?? []),
  ]);
  const rows =
    (
      await db
        .prepare(
          `SELECT * FROM class_passes WHERE (status <> 'cancelled' OR paid_late_at IS NOT NULL) ${q ? 'AND (holder_email LIKE ? OR upper(last4) = upper(?))' : ''} ORDER BY id DESC LIMIT 100`
        )
        .bind(...(q ? [`%${q}%`, q] : []))
        .all<PassRow>()
        .catch(() => ({ results: [] as PassRow[] }))
    ).results ?? [];
  const tz = siteTimeZone();
  const now = new Date();
  const sold = await Promise.all(
    rows.map(async (p) => ({
      p,
      left: p.kind === 'pack' ? await passBalance(db, p.id) : null,
      frozen: await passFrozen(db, p),
      quote: p.status === 'active' ? await refundQuote(db, p, now, tz) : null,
    }))
  );
  const names = new Map(classes.map((c) => [c.id, c.name]));
  const active = types.filter((t) => !t.archived);

  return (
    <div>
      <Link href="/admin/classes" className={ui.back}><ArrowLeft size={14} aria-hidden="true" /> Classes</Link>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Class passes</h1>
          <p className={ui.sub}>
            Packs of classes that never expire, or unlimited classes for a set number of days. Buyers book with the pass instead of paying each time. Nothing
            renews by itself, and an unused pass can be cancelled for a full refund within 5 business days.
          </p>
        </div>
      </div>

      <section className={ui.section} aria-labelledby="cp-sell">
        <h2 id="cp-sell" className={ui.sectionTitle}>Selling</h2>
        <PassSettingsForm enabled={settings.enabled} dailyCapCents={settings.dailyCapCents} sellable={CLASS_PASSES_SELLABLE} />
      </section>

      <section className={ui.section} aria-labelledby="cp-types">
        <h2 id="cp-types" className={ui.sectionTitle}>Passes for sale</h2>
        {active.map((t) => (
          <details key={t.id} style={{ borderTop: '1px solid var(--border)', padding: '12px 0' }}>
            <summary style={{ cursor: 'pointer' }}>
              <strong>{t.name}</strong> · {passSize(t.kind, t.credits, t.termDays)} · {formatPrice(t.priceCents / 100)} ·{' '}
              {t.scope === 'all' ? 'all classes' : t.classIds.map((c) => names.get(c) ?? 'a removed class').join(', ')}
              {!t.visible && <span className={`${ui.badge} ${ui.badgeHidden}`} style={{ marginLeft: 8 }}>Hidden</span>}
            </summary>
            <div style={{ marginTop: 12 }}>
              <PassTypeForm
                id={t.id}
                classes={classes}
                initial={{
                  name: t.name,
                  kind: t.kind,
                  credits: String(t.credits ?? 5),
                  termDays: String(t.termDays ?? 30),
                  price: (t.priceCents / 100).toFixed(2),
                  scope: t.scope,
                  classIds: t.classIds,
                  visible: t.visible,
                }}
              />
            </div>
          </details>
        ))}
        <details open={!active.length} style={{ borderTop: '1px solid var(--border)', padding: '12px 0' }}>
          <summary style={{ cursor: 'pointer' }}>Add a pass</summary>
          <div style={{ marginTop: 12 }}>
            <PassTypeForm classes={classes} />
          </div>
        </details>
      </section>

      <section className={ui.section} aria-labelledby="cp-sold">
        <h2 id="cp-sold" className={ui.sectionTitle}>Passes sold</h2>
        <form method="get" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label htmlFor="cp-q" className={ui.label} style={{ alignSelf: 'center' }}>Find</label>
          <input id="cp-q" name="q" className={ui.input} defaultValue={q} placeholder="Email, or the code’s last 4" style={{ flex: '1 1 220px' }} />
          <button type="submit" className={ui.secondary}>Search</button>
        </form>
        {!sold.length && <p className={ui.help}>{q ? 'No pass matches.' : 'None sold yet.'}</p>}
        <ul className={ui.rows}>
          {sold.map(({ p, left, frozen, quote }) => (
            <li key={p.id} className={ui.row} style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
              <span className={ui.rowText} style={{ flex: '1 1 280px' }}>
                <span className={ui.rowName}>
                  {p.holder_name} · {p.name}
                  {frozen && <span className={`${ui.badge} ${ui.badgeHidden}`} style={{ marginLeft: 8 }}>Disputed at the bank</span>}
                  {p.refund_failed === 1 && (
                    <span className={ui.badge} style={{ marginLeft: 8, color: 'var(--error-text, #b42318)' }}>
                      Refund failed
                    </span>
                  )}
                </span>
                <span className={ui.rowMeta}>
                  {p.holder_email}
                  {p.last4 ? ` · code …${p.last4}` : ''} · {p.paid_late_at ? 'Cancelled, then paid' : (STATUS[p.status] ?? p.status)}
                  {p.paid_at ? ` · bought ${formatWhen(p.paid_at, tz)}` : ''}
                </span>
                <span className={ui.rowMeta}>
                  {p.kind === 'pack' ? `${Math.max(0, left ?? 0)} of ${p.credits} classes left` : p.ends_at ? `unlimited until ${formatWhen(p.ends_at, tz)}` : passSize(p.kind, p.credits, p.term_days)} · paid{' '}
                  {formatPrice((p.price_cents + p.tax_cents) / 100)}
                  {p.refunded_cents ? ` · refunded ${formatPrice(p.refunded_cents / 100)}` : ''}
                  {p.status === 'refunding' && p.refund_failed ? ' · Stripe refused the refund' : ''}
                  {p.status === 'refunded' && p.refund_failed
                    ? ` · A REFUND FAILED AT STRIPE after it went out${p.refund_failed_ref ? ` (${p.refund_failed_ref})` : ''}: refund that again in Stripe`
                    : ''}
                  {p.status === 'active' && p.delivered_at == null ? ' · its email hasn’t gone yet' : ''}
                  {p.paid_late_at ? ' · PAID AFTER IT WAS CANCELLED: refund it in Stripe' : ''}
                  {p.refund_note ? ` · ${p.refund_note}` : ''}
                </span>
              </span>
              <PassActions id={p.id} status={frozen ? 'frozen' : p.status} refundCents={quote?.cents ?? 0} refundFailed={p.refund_failed === 1} pendingCents={p.refund_cents} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
