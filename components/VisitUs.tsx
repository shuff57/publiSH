import { directionsHref, hoursWords, telHref, type VisitInfo } from '@/lib/visit';
import styles from './VisitUs.module.css';

/**
 * Where the business is, when it is open and how to call, from Admin → Pages → Site facts (lib/visit-site.ts).
 * `compact`: the footer's column, on every page. Otherwise the contact page's card, with buttons for the two things
 * people come for (its hours are VisitHours).
 */
export default function VisitUs({ info, compact = false }: { info: VisitInfo; compact?: boolean }) {
  const tel = telHref(info.phone);
  const status = info.status && (
    <p className={styles.status} data-open={info.status.open || undefined} data-visit-status="" data-until={info.status.until}>
      <i aria-hidden="true" />
      {info.status.text}
    </p>
  );
  if (compact) {
    return (
      <address className={styles.compact}>
        {status}
        {info.address && (
          <a href={directionsHref(info.address)} target="_blank" rel="noopener noreferrer" className={styles.line} aria-label={`${info.address.replace(/\n/g, ', ')}: get directions (opens in a new tab)`}>
            {info.address}
          </a>
        )}
        {info.phone && (tel ? <a href={tel} className={styles.line}>{info.phone}</a> : <span className={styles.line}>{info.phone}</span>)}
        {info.hours.map((h, i) => (
          <span key={i} className={styles.hour}>{h.days}: {hoursWords(h.time)}</span>
        ))}
      </address>
    );
  }
  return (
    <section className={styles.card} aria-label="Visit us" data-part="visit">
      {status}
      {info.address && (
        // A link, like the same address in the footer.
        <a href={directionsHref(info.address)} target="_blank" rel="noopener noreferrer" className={`${styles.address} ${styles.map}`} aria-label={`${info.address.replace(/\n/g, ', ')}: open the map (opens in a new tab)`}>{info.address}</a>
      )}
      {(info.address || tel) && (
        <div className={styles.buttons}>
          {info.address && <a href={directionsHref(info.address)} target="_blank" rel="noopener noreferrer" className="btn-outline">Get directions</a>}
          {tel && <a href={tel} className="btn-outline">Call {info.phone}</a>}
        </div>
      )}
      {info.phone && !tel && <p className={styles.address}>{info.phone}</p>}
    </section>
  );
}

/** The week's hours as a table (the contact page, under the card on a computer and under the form on a phone). */
export function VisitHours({ hours }: { hours: VisitInfo['hours'] }) {
  if (!hours.length) return null;
  return (
    <section className={styles.week} aria-label="Opening hours">
      <h2 className={styles.weekTitle}>Opening hours</h2>
      <dl className={styles.hours}>
        {hours.map((h, i) => (
          <div key={i}>
            <dt>{h.days}</dt>
            <dd>{hoursWords(h.time)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
