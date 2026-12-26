// The owner board's Marketing tab (publiSH's /admin/marketing, lib/marketing.ts). Clients do their own marketing
// (their to-do list is on their own Admin → Report); this shows, per client:
// - Live clients: this month's to-do progress, read-only (the owner never ticks a client's items), and last
//   month's numbers, both fetched signed from the site; whether the report on the 1st went, and its switch;
// - every client: the add-ons switched on (haSHtag, email newsletters, own mail server, with their monthly prices), and the minutes log:
//   each row for one setup part (flat prices, lib/marketing.ts SETUP_PARTS) or general help. Per part, the minutes
//   logged next to the minutes its price pays for at the owner's hourly rate (set once at the top, $35 until changed).
// Plain forms, no client script; the board's own look (OwnerAdmin.module.css, docs/ux-council.md): one card per
// site, no filled buttons, folds for the rest, notices beside their cause.
import { ADD_ON_READY } from '@/lib/hosting-plans';
import Link from 'next/link';
import type { OwnerSession } from '@/lib/publish-owner';
import type { AddonBilling, AddonLine } from '@/lib/billing-addons';
import { ADDON_MONTHLY, CLIENT_OFF, DEFAULT_RATE_CENTS, dollars, MINUTES_MAX, MINUTES_NOTE_MAX, NOTE_MAX, partOf, partTimes, SETUP_PARTS, type MinutesRow } from '@/lib/marketing';
import { monthName, type MonthlyReport } from '@/lib/monthly-report';
import { reportLines } from '@/lib/email/templates/monthly-report';
import { DEFAULT_MAIL_BUDGET, DEFAULT_MAIL_CAP, DEFAULT_MAIL_DAY_BUDGET, doneCount, MAIL_CAP_STEPS, MAIL_WARMUP, todoItem, WEEKS, type TodoSummary } from '@/lib/marketing-todo-items';
import { Frame } from './OwnerAdmin';
import AmountField from './AmountField';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

export interface MarketingCard {
  key: string;
  name: string;
  url: string;
  stage: 'preview' | 'trial' | 'live' | null;
  /** Live and open: the report goes to these. */
  live: boolean;
  /** Not paused, taken down or past its trial (lib/hosted-stage.ts siteState); absent: open. Only open sites send newsletters. */
  open?: boolean;
  /** The board's report switch (no row: on). */
  reportOn: boolean;
  /** Where the report goes: its own address, else the client's editor email on the board. */
  reportEmail: string;
  editorEmail: string;
  notes: string;
  hashtag: boolean;
  newsletters: boolean;
  ownMail: boolean;
  /** SEO tracking (lib/seo-tracking.ts), the competitor watched ("" for none), and the latest month received, if any. */
  seo: boolean;
  seoCompetitor: string;
  /** SEO tracking's rankings domain ("" or absent for the site's own; marketing_clients.seo_domain). */
  seoDomain?: string;
  /** The site's own domain in use (without www), if any: the card says when the rankings domain differs from it. */
  seoOwnDomain?: string;
  seoLatest: { month: string; phrases: number } | null;
  /**
   * The owner-set weight for this client's share of the shared newsletter budget, and the most it sends an hour
   * (marketing_clients.mail_cap, one of MAIL_CAP_STEPS); null: the default (200). Not a send rate on its own.
   */
  mailCap: number | null;
  /**
   * What this client's site gets now from the shared budget, this UTC hour and day (lib/marketing.ts previewMailShares:
   * the numbers mailShare hands the site, read only). Null: Email newsletters off, its sending records not green, or the site not open (open), so
   * it gets no share. Absent: the shares couldn't be read just now, so the card says nothing about them.
   */
  mailShare?: { cap: number; hour: number; day: number } | null;
  /** The ticked monthly add-ons' billing on the hosting subscription, and the real total (lib/billing-addons.ts). */
  billing?: AddonBilling;
  /** Live clients: the site's answer (numbers and to-do), or why it couldn't be read. Null for the rest. */
  report: { ok: true; report: MonthlyReport } | { ok: false; why: string } | null;
  sentAt: string | null;
  error: string | null;
  minutes: MinutesRow[];
}

const day = (at: string) => {
  const d = new Date(`${at.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : at;
};
const mins = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
const STAGE: Record<string, string> = { preview: 'Preview', trial: 'Free trial', live: 'Live' };

const DID: Record<string, string> = {
  report: 'Report switch saved.',
  addons: 'Add-ons saved. The site shows them within a couple of minutes.',
  client: 'Saved.',
  minutes: 'Minutes added.',
  unminutes: 'Row removed.',
  rate: 'Hourly rate saved.',
  mailcap: 'Cap saved. The site uses it from its next hourly check with publiSH.',
  budget: 'Budget saved. Each client gets its share from its next hourly check.',
  bill: 'The add-ons are on the hosting subscription. Stripe bills them with the next invoice.',
  apply_prices: 'Every subscriber’s add-ons are at today’s prices. The difference for this period goes on their next invoice.',
  prices_later: 'Done, except for sites whose payment is overdue: it takes effect for them once they pay.',
  addons_later: 'Saved. This site’s payment is overdue: it takes effect once they pay.',
  bill_later: 'This site’s payment is overdue: it takes effect once they pay.',
};

const PER: Record<'month' | 'year', string> = { month: 'a month', year: 'a year' };
const LINE_STATE: Record<AddonLine['state'], string> = {
  billed: 'on the hosting subscription',
  overdue: 'Add-on stays on the bill while the payment is overdue.',
  free: 'free until they subscribe; the subscription link includes it',
  manual: 'billed by hand: this client has no Stripe subscription',
  paused: 'not billed while the site isn’t a paying customer',
  held: 'on, not billed: its charge was removed in Stripe',
  pending: 'on, not billed yet',
};

/** How the ticked monthly add-ons are billed, on the client's own hosting subscription (owner, 2026-12-12). */
function AddonBillingNote({ c }: { c: MarketingCard }) {
  const b = c.billing;
  if (!b || (!b.lines.length && b.total === null)) return null;
  const per = PER[b.interval ?? 'month'];
  const held = b.lines.some((l) => l.state === 'held');
  return (
    <div className={styles.fields} style={{ marginTop: 16 }}>
      <p className={ui.label} style={{ margin: 0 }}>Billing</p>
      {b.lines.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4, fontSize: '0.875rem' }}>
          {b.lines.map((l) => (
            <li key={l.addon} data-state={l.state}>
              {l.state === 'held' || l.state === 'pending' ? '⚠ ' : ''}
              {l.name} · ${l.price} {per} · {LINE_STATE[l.state]}
            </li>
          ))}
        </ul>
      )}
      {b.total !== null && b.hosting !== null && (
        <p className={ui.help} style={{ margin: 0 }}>
          Billed {b.interval === 'year' ? 'each year' : 'each month'} at today’s prices (a Shop that subscribed before 2026-12-19 still pays its old price in Stripe until you move it at its renewal): hosting ${b.hosting}
          {b.lines.filter((l) => l.state === 'billed').map((l) => ` + ${l.name} $${l.price}`).join('')} = <b>${b.total}</b>, on one invoice.
        </p>
      )}
      {b.canBill && (
        <form method="post" action="/api/publish/owner/marketing">
          <input type="hidden" name="site" value={c.key} />
          <input type="hidden" name="action" value="bill" />
          <button type="submit" className={ui.ghost} data-busy="Billing…">{held ? 'Bill it again' : 'Bill now'}</button>
        </form>
      )}
    </div>
  );
}

/** The client's to-do, read-only: what they've ticked this month. */
/**
 * The cap card's plain answer: what this client's weight means right now, from the same numbers its site is handed
 * (MarketingCard.mailShare), or why it gets none.
 */
function MailShareNow({ c }: { c: MarketingCard }) {
  const weight = c.mailCap ?? DEFAULT_MAIL_CAP;
  const head = `Weight ${weight.toLocaleString('en-US')}, up to ${weight.toLocaleString('en-US')} an hour.`;
  const s = c.mailShare;
  if (s === undefined) return null;
  if (!s && c.open === false)
    return (
      <p className={styles.note} data-kind="warn" style={{ marginTop: 4 }}>
        {head} Now 0: the site is paused or taken down, so it sends no newsletters and gets no share of the budget until it is open again.
      </p>
    );
  if (!s)
    return (
      <p className={styles.note} data-kind="warn" style={{ marginTop: 4 }}>
        {head} Now 0: its sending records aren’t all green yet, so it gets no share of the budget.
      </p>
    );
  if (s.hour < 1 || s.day < 1)
    return (
      <p className={styles.note} data-kind="warn" style={{ marginTop: 4 }}>
        {head} Now about {s.hour.toLocaleString('en-US')} an hour and {s.day.toLocaleString('en-US')} a day: its share of the budget rounds down to nothing, so it sends nothing. Raise the budget, or lower other clients’ weights.
      </p>
    );
  return (
    <p className={styles.address} style={{ marginTop: 4 }}>
      {head} Now about {s.hour.toLocaleString('en-US')} an hour and {s.day.toLocaleString('en-US')} a day (this UTC hour and day).
    </p>
  );
}

function TodoList({ todo }: { todo: TodoSummary }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4, fontSize: '0.875rem' }} aria-label={`${monthName(todo.month)} to-do`}>
      {todo.items.map((i) => {
        const item = todoItem(i.id);
        const extra = i.id === 'gposts' ? ` (${i.count ?? 0} of ${WEEKS} weeks)` : i.id === 'checks' && i.count ? ` (${i.count} to fix)` : i.id === 'reviews' && i.count === 0 ? ' (no new reviews)' : '';
        return (
          <li key={i.id} style={{ display: 'flex', gap: 8, color: i.done ? undefined : 'var(--text-muted)' }}>
            <span aria-hidden="true" style={{ width: '1em' }}>{i.done ? '✓' : '○'}</span>
            <span>
              {item.label}
              {extra}
              {item.auto && <span className={styles.address}> · ticks itself</span>}
              <span className="sr-only">{i.done ? ' (done)' : ' (not yet)'}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Minutes({ c, rateCents, today }: { c: MarketingCard; rateCents: number; today: string }) {
  const parts = partTimes(c.minutes, rateCents);
  return (
    <>
      {parts.length === 0 ? (
        <p className={ui.help} style={{ marginTop: 0 }}>Log each part as you set it up, to see whether its price covers the time.</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: '0 0 12px', padding: 0, display: 'grid', gap: 4, fontSize: '0.875rem' }} aria-label={`${c.name}: time per part`}>
          {parts.map((p) => (
            <li key={p.id}>
              <strong>{p.label}</strong> · {mins(p.logged)} logged
              {p.paid === null ? (
                <span className={styles.address}> · not charged</span>
              ) : (
                <>
                  {' '}· its {dollars(p.cents!)} pays for {mins(p.paid)}
                  {p.under && <strong> · over by {mins(p.logged - p.paid!)}</strong>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {c.minutes.length > 0 && (
        <ul className={styles.list} style={{ gap: 6, marginBottom: 12 }} aria-label={`${c.name}: minutes`}>
          {c.minutes.map((m) => (
            <li key={m.id} className={styles.row} style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center' }}>
              <span>
                <strong>{day(m.day)}</strong> · {partOf(m.part).label} · {mins(m.minutes)}
                {m.note && <span className={styles.address}> · {m.note}</span>}
              </span>
              <form method="post" action="/api/publish/owner/marketing">
                <input type="hidden" name="site" value={c.key} />
                <input type="hidden" name="action" value="unminutes" />
                <input type="hidden" name="id" value={m.id} />
                <button type="submit" className={ui.ghost} data-busy="Removing…" aria-label={`Remove ${mins(m.minutes)} on ${day(m.day)}`}>Remove</button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form method="post" action="/api/publish/owner/marketing" className={styles.fields}>
        <input type="hidden" name="site" value={c.key} />
        <input type="hidden" name="action" value="minutes" />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
          <div className={ui.field}>
            <label htmlFor={`mk-day-${c.key}`} className={ui.label}>Day</label>
            <input id={`mk-day-${c.key}`} name="day" type="date" className={ui.input} defaultValue={today} required />
          </div>
          <div className={ui.field}>
            <label htmlFor={`mk-part-${c.key}`} className={ui.label}>Part</label>
            <select id={`mk-part-${c.key}`} name="part" className={ui.select} defaultValue={c.minutes.length ? 'help' : 'site'}>
              {SETUP_PARTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                  {p.cents === null ? '' : ` (${dollars(p.cents)})`}
                </option>
              ))}
            </select>
          </div>
          <div className={ui.field}>
            <label htmlFor={`mk-min-${c.key}`} className={ui.label}>Minutes</label>
            <input id={`mk-min-${c.key}`} name="minutes" className={ui.input} inputMode="numeric" pattern="[0-9]*" min={1} max={MINUTES_MAX} required placeholder="45" />
          </div>
        </div>
        <div className={ui.field}>
          <label htmlFor={`mk-mnote-${c.key}`} className={ui.label}>Note (optional)</label>
          <input id={`mk-mnote-${c.key}`} name="note" className={ui.input} maxLength={MINUTES_NOTE_MAX} placeholder="What it was about" />
        </div>
        <div className={styles.saveRow}>
          <button type="submit" className={ui.secondary} data-busy="Adding…">Add minutes</button>
        </div>
      </form>
    </>
  );
}

function Card({ c, lastMonth, rateCents, today, saved, did, error, mailBudget }: { c: MarketingCard; lastMonth: string; rateCents: number; today: string; saved: boolean; did?: string; error?: string | null; mailBudget: { hour: number; day: number } }) {
  const to = c.reportEmail || c.editorEmail;
  const todo = c.report?.ok ? (c.report.report.todo ?? null) : null;
  const n = todo ? doneCount(todo) : 0;
  const all = !!todo && todo.items.length > 0 && n === todo.items.length;
  const clientOff = !!todo?.reportOff;
  const open = (what: string) => (saved && did === what) || undefined;
  return (
    <li id={`mk-${c.key}`} className={styles.site} data-tone={all ? 'ok' : undefined} style={{ scrollMarginTop: 88 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>{c.name}</span>
          <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{c.url.replace(/^https:\/\//, '')}</a>
        </div>
        {c.live ? (
          <span className={styles.stage} data-tone={all ? 'ok' : undefined}>{todo ? (all ? `✓ All ${n} done this month` : `${n} of ${todo.items.length} done this month`) : 'To-do not read'}</span>
        ) : (
          <span className={styles.stage}>{c.stage ? STAGE[c.stage] : 'Not on the board'}{c.stage === 'live' ? ' (paused)' : ''}</span>
        )}
      </div>
      {saved && did && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did] ?? 'Saved.'}</p>}
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}

      {c.live && (todo ? <TodoList todo={todo} /> : c.report && !c.report.ok ? <p className={styles.note} data-kind="warn">{c.report.why}</p> : null)}

      <div className={styles.panels} style={{ marginTop: c.live ? 12 : 0 }}>
        {c.live && (
          <details className={styles.panel} open={open('report')}>
            <summary>
              {monthName(lastMonth)} report{!c.reportOn || clientOff ? <span className={styles.address}> · off</span> : null}
            </summary>
            <p className={ui.help}>
              {!c.reportOn
                ? 'You switched the report off: nothing goes to them on the 1st.'
                : clientOff
                  ? 'They switched the report off on their Admin → Report.'
                  : c.sentAt
                    ? `Sent ${day(c.sentAt)} to ${to}.`
                    : c.error && c.error !== CLIENT_OFF
                      ? `Not sent: ${c.error} It is tried again each day until the 3rd.`
                      : to
                        ? `Goes to ${to} on the 1st, with their to-do list for the month.`
                        : 'No email to send it to: add one under Client below.'}
            </p>
            {c.report?.ok ? (
              <dl className={styles.facts}>
                {reportLines(c.report.report).map((l) => (
                  <div key={l.label} style={{ display: 'contents' }}>
                    <dt>{l.label}</dt>
                    <dd>{l.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <form method="post" action="/api/publish/owner/marketing" style={{ marginTop: 12 }}>
              <input type="hidden" name="site" value={c.key} />
              <input type="hidden" name="action" value="report" />
              <input type="hidden" name="report" value={c.reportOn ? 'off' : 'on'} />
              <button type="submit" className={ui.ghost} data-busy="Saving…">{c.reportOn ? 'Turn the report off' : 'Turn the report on'}</button>
            </form>
          </details>
        )}
        <details className={styles.panel} open={open('minutes') || open('unminutes')}>
          <summary>
            Minutes{c.minutes.length ? <span className={styles.address}> · {mins(c.minutes.reduce((t, m) => t + m.minutes, 0))}</span> : null}
          </summary>
          <Minutes c={c} rateCents={rateCents} today={today} />
        </details>
        <details className={styles.panel} open={open('addons') || open('bill') || open('addons_later') || open('bill_later') || open('mailcap') || open('client')}>
          <summary>
            Add-ons and client
            {c.hashtag || c.newsletters || c.ownMail || c.seo ? <span className={styles.address}> · {[c.hashtag && 'haSHtag', c.newsletters && 'email newsletters', c.ownMail && 'own mail server', c.seo && 'SEO tracking'].filter(Boolean).join(', ')}</span> : null}
          </summary>
          <form method="post" action="/api/publish/owner/marketing" className={styles.fields}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="addons" />
            <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
              <legend className={ui.label}>Add-ons</legend>
              <label className={styles.check}>
                <input type="checkbox" name="hashtag" defaultChecked={c.hashtag} disabled={!ADD_ON_READY.hashtag} /> haSHtag access{' '}
                <span className={styles.address}>· {ADD_ON_READY.hashtag ? `${dollars(ADDON_MONTHLY.hashtag)} a month` : 'coming soon'}</span>
              </label>
              <label className={styles.check}>
                {/* Not for sale until ready (lib/hosting-plans.ts ADD_ON_READY): shown, but can't be switched on. */}
                <input type="checkbox" name="newsletters" defaultChecked={c.newsletters} disabled={!ADD_ON_READY.newsletters} /> Email newsletters{' '}
                <span className={styles.address}>· {ADD_ON_READY.newsletters ? `${dollars(ADDON_MONTHLY.newsletters)} a month` : 'coming soon'}</span>
              </label>
              <label className={styles.check}>
                <input type="checkbox" name="own_mail" defaultChecked={c.ownMail} disabled={!ADD_ON_READY.mail} /> Own mail server{' '}
                <span className={styles.address}>· {ADD_ON_READY.mail ? `${dollars(ADDON_MONTHLY.mail)} a month` : 'coming soon'}</span>
              </label>
              <label className={styles.check}>
                <input type="checkbox" name="seo" defaultChecked={c.seo} disabled={!ADD_ON_READY.seo} /> SEO tracking{' '}
                <span className={styles.address}>· {ADD_ON_READY.seo ? `${dollars(ADDON_MONTHLY.seo)} a month` : 'coming soon'}</span>
              </label>
              <p className={ui.help} style={{ margin: 0 }}>haSHtag, newsletters and the mail server each add their item to the client’s to-do list. SEO tracking gives them up to 10 search phrases in Get started.</p>
            </fieldset>
            <div className={ui.field}>
              <label htmlFor={`mk-competitor-${c.key}`} className={ui.label}>
                Competitor watched
              </label>
              <input id={`mk-competitor-${c.key}`} name="seo_competitor" className={ui.input} defaultValue={c.seoCompetitor} maxLength={253} placeholder="example.com" aria-describedby={`mk-competitor-help-${c.key}`} />
              <p id={`mk-competitor-help-${c.key}`} className={ui.help}>
                For SEO tracking: one website whose Google rankings are shown next to theirs, for the same phrases. Leave it empty for none.
                {c.seoLatest ? ` Last results received: ${monthName(c.seoLatest.month)}, ${c.seoLatest.phrases} ${c.seoLatest.phrases === 1 ? 'phrase' : 'phrases'}.` : ''}
              </p>
            </div>
            <div className={ui.field}>
              <label htmlFor={`mk-rankings-${c.key}`} className={ui.label}>
                Rankings domain, only if the site is reached at another address
              </label>
              <input id={`mk-rankings-${c.key}`} name="seo_domain" className={ui.input} defaultValue={c.seoDomain ?? ''} maxLength={253} placeholder="example.com" aria-describedby={`mk-rankings-help-${c.key}`} />
              <p id={`mk-rankings-help-${c.key}`} className={ui.help}>
                For SEO tracking only. Leave it empty to check the site’s own domain in use, or its address if it has none. Saved only if the site’s address forwards to it.
              </p>
              {c.seoDomain && c.seoOwnDomain && c.seoDomain.replace(/^www\./, '') !== c.seoOwnDomain && (
                <p className={ui.help} role="status" data-rankings-differs>
                  Rankings are checked for {c.seoDomain}, not for the site’s own domain {c.seoOwnDomain}. Clear it to check {c.seoOwnDomain}.
                </p>
              )}
            </div>
            <div className={styles.saveRow}>
              <button type="submit" className={ui.secondary} data-busy="Saving…">Save add-ons</button>
            </div>
          </form>
          <AddonBillingNote c={c} />
          {/* The cap card: only while Email newsletters is for sale and on for this client (ADD_ON_READY.newsletters). */}
          {ADD_ON_READY.newsletters && c.newsletters && (
            <form method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ marginTop: 16 }}>
              <input type="hidden" name="site" value={c.key} />
              <input type="hidden" name="action" value="mailcap" />
              <div className={ui.field}>
                <label htmlFor={`mk-cap-${c.key}`} className={ui.label}>Share of the newsletter budget</label>
                <select id={`mk-cap-${c.key}`} name="cap" className={ui.input} defaultValue={String(c.mailCap ?? DEFAULT_MAIL_CAP)}>
                  {MAIL_CAP_STEPS.map((n) => (
                    <option key={n} value={n}>{n.toLocaleString('en-US')}</option>
                  ))}
                </select>
                <p className={ui.help}>
                  A weight, not a send rate. All clients share one newsletter budget ({mailBudget.hour.toLocaleString('en-US')} an hour, {mailBudget.day.toLocaleString('en-US')} a day), split in proportion to these numbers, and a client never sends more than its own number an hour. Start at {DEFAULT_MAIL_CAP}; automatic emails count too.
                </p>
                <MailShareNow c={c} />
              </div>
              <div className={styles.saveRow}>
                <button type="submit" className={ui.secondary} data-busy="Saving…">Save cap</button>
              </div>
            </form>
          )}
          <form method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ marginTop: 16 }}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="client" />
            <div className={ui.field}>
              <label htmlFor={`mk-email-${c.key}`} className={ui.label}>Report email</label>
              <input id={`mk-email-${c.key}`} name="email" className={ui.input} inputMode="email" defaultValue={c.reportEmail} placeholder={c.editorEmail || 'name@example.com'} />
              <p className={ui.help}>{c.editorEmail ? `Empty: the report goes to their editor email, ${c.editorEmail}.` : 'Where the monthly report goes once they are Live.'}</p>
            </div>
            <div className={ui.field}>
              <label htmlFor={`mk-notes-${c.key}`} className={ui.label}>Notes</label>
              <textarea id={`mk-notes-${c.key}`} name="notes" className={ui.textarea} rows={3} maxLength={NOTE_MAX} defaultValue={c.notes} placeholder="What they asked for help with, what to show them next time." />
            </div>
            <div className={styles.saveRow}>
              <button type="submit" className={ui.secondary} data-busy="Saving…">Save</button>
            </div>
          </form>
        </details>
      </div>
    </li>
  );
}

export default function MarketingBoard({
  owner,
  lastMonth,
  today,
  rateCents,
  mailBudget = { hour: DEFAULT_MAIL_BUDGET, day: DEFAULT_MAIL_DAY_BUDGET },
  zeroShares = [],
  cards,
  saved,
  did,
  error,
  rateError = false,
  typedRate,
  reportsOff,
  billedSites = 0,
}: {
  owner: OwnerSession;
  lastMonth: string;
  /** "2026-12-10", the owner's day: the minutes form's default. */
  today: string;
  rateCents: number;
  /** The shared newsletter address's emails an hour and a day, all clients together (lib/marketing.ts mailBudget). */
  mailBudget?: { hour: number; day: number };
  /** Sites with a monthly add-on on their subscription: "Apply new prices" moves them all (lib/billing-addons.ts). */
  billedSites?: number;
  /** Clients with green records whose rounded-down share is 0 an hour at this budget: they send nothing. */
  zeroShares?: string[];
  cards: MarketingCard[];
  saved?: string;
  did?: string;
  error?: string | null;
  /** The error is about the hourly rate: shown beside it, not at the top. */
  rateError?: boolean;
  /** A refused rate, as typed: back in its box. */
  typedRate?: string;
  /** PUBLISH_REPORT_SECRET is not set: reports can't be fetched or sent. */
  reportsOff: boolean;
}) {
  const errorOnCard = (error && saved && cards.some((c) => c.key === saved)) || rateError;
  const live = cards.filter((c) => c.live);
  const before = cards.filter((c) => !c.live);
  const list = (cs: MarketingCard[]) => (
    <ul className={styles.list}>
      {cs.map((c) => (
        <Card key={c.key} c={c} lastMonth={lastMonth} rateCents={rateCents} today={today} saved={saved === c.key && !error} did={did} error={saved === c.key ? error : null} mailBudget={mailBudget} />
      ))}
    </ul>
  );
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Marketing</h1>
        <p className={ui.sub}>
          Each client does their own marketing from a monthly to-do list on their Admin → Report. Here: how far they are, the report on the 1st, and the minutes you spent helping. <Link href="/admin" className={styles.quietAction}>← Hosted sites</Link>
        </p>
      </div>
      {error && !errorOnCard && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {reportsOff && <div className={styles.quiet}>Reports are off until PUBLISH_REPORT_SECRET is set on publiSH and each client site has its REPORT_KEY (scripts/report-key.ts).</div>}

      <form id="mk-rate" method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ scrollMarginTop: 88, marginBottom: 24 }}>
        <input type="hidden" name="action" value="rate" />
        <label className={ui.field} style={{ maxWidth: 320 }}>
          <span className={ui.label}>Your hourly rate</span>
          {/* The board's money box (one reader for what is typed): "Reads as $40." live; empty goes back to $35. */}
          <AmountField
            initial={typedRate ?? (rateCents / 100).toLocaleString('en-US', { minimumFractionDigits: rateCents % 100 ? 2 : 0, maximumFractionDigits: 2 })}
            invalid={typedRate !== undefined}
            required={false}
            className={ui.input}
            hintClass={styles.fieldHint}
            moneyClass={ui.money}
          />
        </label>
        <div className={styles.saveRow}>
          <button type="submit" className={ui.secondary} data-busy="Saving…">Save rate</button>
          {did === 'rate' && !saved && !error && <p className={styles.note} data-kind="ok" role="status">✓ {DID.rate}</p>}
          {rateError && error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
        </div>
        <p className={ui.help} style={{ margin: 0 }}>
          Setup prices are flat: {SETUP_PARTS.filter((p) => p.cents !== null).map((p) => `${p.label.replace(/ setup$/, '')} ${dollars(p.cents!)}`).join(', ')}. Each card shows the minutes a price pays for at this rate (price ÷ rate × 60) next to the minutes you logged. Empty goes back to {dollars(DEFAULT_RATE_CENTS)}.
        </p>
      </form>

      {/* The shared newsletter budget: only while Email newsletters is for sale (ADD_ON_READY.newsletters). */}
      {ADD_ON_READY.newsletters && (
        <form id="mk-budget" method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ scrollMarginTop: 88, marginBottom: 24 }}>
          <input type="hidden" name="action" value="budget" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, maxWidth: 420 }}>
            <div className={ui.field}>
              <label htmlFor="mk-budget-n" className={ui.label}>Newsletter emails an hour</label>
              <input id="mk-budget-n" name="budget" className={ui.input} inputMode="numeric" pattern="[0-9,]*" maxLength={7} defaultValue={String(mailBudget.hour)} />
            </div>
            <div className={ui.field}>
              <label htmlFor="mk-budget-day" className={ui.label}>A day</label>
              <input id="mk-budget-day" name="day" className={ui.input} inputMode="numeric" pattern="[0-9,]*" maxLength={9} defaultValue={String(mailBudget.day)} />
            </div>
          </div>
          <div className={styles.saveRow}>
            <button type="submit" className={ui.secondary} data-busy="Saving…">Save budget</button>
            {did === 'budget' && !saved && !error && <p className={styles.note} data-kind="ok" role="status">✓ {DID.budget}</p>}
          </div>
          <p className={ui.help} style={{ margin: 0 }}>
            Every client’s newsletters go from one shared address, so these are the most it sends, all clients together (week 1 until you set others). Each client with Email newsletters and green records gets a share of both in proportion to its weight on its card. Never set them above the mail server’s caps: raise the two together, the mail server first. Each step below is its own yes, taken only while Postmaster and SNDS are green, complaints stay under 0.1% and hard bounces under 2%; nothing rises by itself. Every client stays at {DEFAULT_MAIL_CAP} an hour (the lowest weight) until Step 6, 5,000 a day: no client at 500 an hour or more before it.
          </p>
          {zeroShares.length > 0 && (
            <p className={styles.note} data-kind="alert" role="status" style={{ marginTop: 8 }}>
              At {mailBudget.hour.toLocaleString('en-US')} an hour and {mailBudget.day.toLocaleString('en-US')} a day, {zeroShares.length === 1 ? 'one client gets' : `${zeroShares.length} clients get`} no sends ({zeroShares.join(', ')}). Raise the budget, or lower other clients’ weights.
            </p>
          )}
          <table className={styles.address} style={{ borderCollapse: 'collapse', marginTop: 8, fontSize: '0.8125rem' }}>
            <caption className="sr-only">The warm-up</caption>
            <thead>
              <tr><th scope="col" style={{ textAlign: 'left', paddingRight: 16 }}>Warm-up</th><th scope="col" style={{ textAlign: 'right', paddingRight: 16 }}>A day</th><th scope="col" style={{ textAlign: 'right' }}>An hour (planned)</th></tr>
            </thead>
            <tbody>
              {MAIL_WARMUP.map((w) => (
                <tr key={w.step}><th scope="row" style={{ textAlign: 'left', paddingRight: 16, fontWeight: 400 }}>{w.live ? `${w.step} (live)` : w.step}</th><td style={{ textAlign: 'right', paddingRight: 16 }}>{w.day.toLocaleString('en-US')}</td><td style={{ textAlign: 'right' }}>{w.hour.toLocaleString('en-US')}</td></tr>
              ))}
            </tbody>
          </table>
          <p className={ui.help} style={{ margin: '4px 0 0' }}>The day caps are yours. A planned hour cap is about 1/4 to 1/8 of its day cap and is set in that step’s yes. Nothing beyond 5,000 a day is decided.</p>
        </form>
      )}

      {/* Owner's answer 5 (2026-12-12): a new add-on price reaches existing subscribers only from here. */}
      {billedSites > 0 && (
        <form id="mk-prices" method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ scrollMarginTop: 88, marginBottom: 24 }}>
          <input type="hidden" name="action" value="apply_prices" />
          <p className={ui.label} style={{ margin: 0 }}>Add-on prices</p>
          <p className={ui.help} style={{ margin: 0 }}>
            New subscribers pay today’s add-on prices. Existing ones keep the price they signed up at until you apply the new ones here, at least 30 days after telling them by email (the hosting terms promise it).
          </p>
          <label className={styles.check}>
            <input type="checkbox" name="confirm" required /> Move all {billedSites === 1 ? '1 subscriber' : `${billedSites} subscribers`} to today’s add-on prices. They were told at least 30 days ago.
          </label>
          <div className={styles.saveRow}>
            <button type="submit" className={ui.secondary} data-busy="Applying…">Apply new prices</button>
            {(did === 'apply_prices' || did === 'prices_later') && !saved && !error && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did]}</p>}
          </div>
        </form>
      )}

      {cards.length === 0 ? (
        <div className={ui.empty}>
          <p>No hosted sites yet.</p>
          <p className={ui.help}>Each site on the board shows here, with its minutes log; Live ones get their to-do progress and the report.</p>
        </div>
      ) : (
        <>
          <section aria-labelledby="mk-live" className={styles.group}>
            <h2 id="mk-live" className={styles.groupTitle}>
              Live clients <span className={styles.groupCount}>{live.length}</span>
            </h2>
            {live.length ? list(live) : <p className={ui.help}>None yet. A client’s to-do progress and monthly report start when their site is Live.</p>}
          </section>
          {before.length > 0 && (
            <section aria-labelledby="mk-before" className={styles.group}>
              <h2 id="mk-before" className={styles.groupTitle}>
                Not Live yet <span className={styles.groupCount}>{before.length}</span>
              </h2>
              <p className={ui.help} style={{ marginTop: 0 }}>Log the setup call here. No report goes to previews, trials or paused sites.</p>
              {list(before)}
            </section>
          )}
        </>
      )}
    </Frame>
  );
}
