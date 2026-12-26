// Admin → Home for a site's owner: one thing to do next, then what is new. Somebody waiting for an answer comes before
// everything; then the order of the day: the site itself, classes coming up, orders to pack, things on sale.
import Link from 'next/link';
import { ArrowRight, CalendarBlank, Check, CaretRight, Clock, Envelope, Package, PencilSimple, Receipt } from '@phosphor-icons/react/dist/ssr';
import type { Icon } from '@phosphor-icons/react';
import { OPEN_TIME } from '@/lib/open-time';
import { EDIT_SITE, type OwnerHome } from '@/lib/admin-home';
import type { TourView } from '@/lib/make-it-yours';
import StartGuide from './StartGuide';
import { bookedWords, shortWhen } from '@/lib/class-words';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerHomePage.module.css';

export interface OwnerHomeProps {
  home: OwnerHome;
  tz: string;
  /** The guided first steps while they are offered and not finished. */
  tour: TourView | null;
  /** The business details have not been filled in yet (a new site before its first version). */
  needsDetails: boolean;
  state: 'preview' | 'offline' | 'live';
  /** A site still being made: whether its owner has asked for it to be opened (lib/open-site.ts). */
  openAsked?: boolean;
  /** Their page is published, so there is something to open. */
  canOpen?: boolean;
  has: { classes: boolean; products: boolean; orders: boolean };
}

/** The bar over the page has the business's name: here, how the site is doing. */
const TITLE = { preview: 'Your new site', offline: 'Your site is not open yet', live: 'Your site is open' };
const STATE = {
  preview: 'Only you can see your site for now.',
  offline: 'Visitors see a short note for now.',
  live: 'People can find it and write to you.',
};

function Row({ href, Mark, title, children }: { href: string; Mark: Icon; title: string; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className={styles.row}>
        <Mark size={28} aria-hidden="true" className={styles.mark} />
        <span className={styles.text}>
          <strong>{title}</strong>
          {children}
        </span>
        <CaretRight size={20} weight="bold" aria-hidden="true" className={styles.go} />
      </Link>
    </li>
  );
}

export default function OwnerHomePage({ home, tz, tour, needsDetails, state, openAsked, canOpen, has }: OwnerHomeProps) {
  const guide = tour && !tour.finished ? tour : null;
  const next = home.classes[0];
  const waiting = home.messages[0];
  /** Who the button answers. Somebody who left no name is an email address: too long for a button. */
  const whole = waiting && !waiting.name.includes('@') ? waiting.name.trim() : '';
  // "Mrs. Lee" is not "Mrs.".
  const who = /^\S+\.\s/.test(whole) ? whole : whole.split(/\s+/)[0];
  const more = home.toAnswer - home.messages.length;
  // One filled button on the screen: Answer while somebody waits, else the next thing to do.
  const card = `${styles.next} ${waiting ? styles.later : ''}`;
  const press = waiting ? styles.second : styles.main;
  /** Nothing else to do first: changing the site is next. */
  const editNext = !needsDetails && !guide && !(state === 'preview' && canOpen);
  return (
    <div className={styles.page}>
      <header>
        <h1 className={ui.title}>{TITLE[state]}</h1>
        <p className={styles.state} data-says-closed={(state === 'preview' && !openAsked && !!guide) || undefined}>{state === 'preview' && openAsked ? `You asked us to open your site. ${OPEN_TIME} Until then, visitors can’t find it.`
          // The strip above says it is not open. Here: what opens it.
          : state === 'preview' && !canOpen ? 'Only you can see your site for now. Publish it, and we open it to visitors.'
          : state === 'preview' && guide ? 'Only you can see your site for now. After the last step, we open it to visitors.' : STATE[state]}</p>
      </header>

      {waiting && (
        <section className={styles.next} aria-labelledby="answer-title">
          <h2 id="answer-title">Messages <span className={styles.count}>{home.toAnswer} to answer</span></h2>
          <ul className={styles.waiting}>
            {home.messages.map((m) => (
              <li key={m.key}>
                <Link href={`/admin/contacts/${m.key}`} className={styles.wait}>
                  <span className={styles.quote}><b>{m.name}:</b> {m.text}</span>{' '}
                  {/* Why the first one is first. */}
                  <span className={styles.since}>{m.days === 0 ? 'New' : `Waiting ${m.days} ${m.days === 1 ? 'day' : 'days'}`}</span>
                  <CaretRight size={18} weight="bold" aria-hidden="true" className={styles.go} />
                </Link>
              </li>
            ))}
          </ul>
          <Link href={`/admin/contacts/${waiting.key}`} className={styles.main}><span className={styles.who}>Answer{who ? ` ${who}` : <span className="sr-only"> {waiting.name}</span>}</span> <ArrowRight size={20} weight="bold" aria-hidden="true" /></Link>
          <Link href="/admin/contacts" className={styles.other}>See all messages{more > 0 && ` (${more} more to answer)`}</Link>
        </section>
      )}

      {needsDetails ? (
        <section className={card} aria-labelledby="next-title">
          <h2 id="next-title">Tell us about your business</h2>
          <p>A few short questions. Your answers fill in your site.</p>
          <Link href="/admin/get-started" className={press}>Start <ArrowRight size={20} weight="bold" aria-hidden="true" /></Link>
        </section>
      ) : guide ? (
        <section className={card} aria-labelledby="next-title">
          <h2 id="next-title">Make it yours</h2>
          <p>{guide.started ? 'You can stop any time. We keep what you did.' : `${guide.steps.length + 1} short steps:`}</p>
          <ol className={styles.steps}>
            {[...guide.steps.map((x) => ({ id: x.id as string, title: x.id === 'look' ? 'Choose your colors, add your logo' : x.title, done: x.status === 'done' })), { id: 'publish', title: 'Publish your page', done: false }].map((x, i) => (
              <li key={x.id} data-done={x.done || undefined} {...(guide.started && x.id === (guide.current?.id ?? 'publish') ? { 'data-here': '', 'aria-current': 'step' as const } : {})}>
                <span aria-hidden="true">{x.done ? <Check size={14} weight="bold" /> : i + 1}</span> {x.title}{x.done && <span className="sr-only">, done</span>}
              </li>
            ))}
          </ol>
          <StartGuide tour={guide} className={press} />
        </section>
      ) : state === 'preview' && canOpen ? (
        <section className={card} aria-labelledby="next-title">
          <h2 id="next-title">Happy with your site?</h2>
          <p>Ask us to open it. We look at it first, then it opens.</p>
          <Link href="/admin/open" className={press}>Ask to open my site <ArrowRight size={20} weight="bold" aria-hidden="true" /></Link>
          <Link href={EDIT_SITE} className={styles.other}>Not yet. Edit my site</Link>
        </section>
      ) : !waiting && (
        <section className={card} aria-labelledby="next-title">
          <h2 id="next-title">Edit my site</h2>
          <p>Change its words, photos and colors.</p>
          <Link href={EDIT_SITE} className={press}><PencilSimple size={20} weight="bold" aria-hidden="true" /> Edit my site</Link>
        </section>
      )}

      <ul className={styles.rows}>
        {/* Somebody waits: that is the one card, and this is a row like the others, so who is coming stays in sight. */}
        {waiting && editNext && (
          <Row href={EDIT_SITE} Mark={PencilSimple} title="Edit my site">
            <span>Change its words, photos and colors.</span>
          </Row>
        )}
        {!waiting && (
          <Row href="/admin/contacts" Mark={Envelope} title="Messages">
            <span>Nobody is waiting for an answer</span>
          </Row>
        )}
        {has.classes && (
          <Row href="/admin/classes" Mark={CalendarBlank} title="Classes">
            {next ? home.classes.map((c) => (
              <span key={c.classId + c.startsAt} className={styles.class}><b>{c.name}</b><span>{shortWhen(c.startsAt, c.endsAt, tz)}</span><span>{bookedWords(c.coming, c.seats)}</span></span>
            )) : <span>No dates coming up. Add one.</span>}
          </Row>
        )}
        {has.orders && (
          <Row href="/admin/orders" Mark={Receipt} title="Orders">
            <span>{home.toPack ? <b>{home.toPack} to pack</b> : 'Nothing to pack'}</span>
          </Row>
        )}
        {has.products && (
          <Row href="/admin/pieces" Mark={Package} title="Products">
            <span>{home.products ? `${home.products} on your site. Add a product or change a price.` : 'Nothing on your site yet. Add your first product.'}</span>
          </Row>
        )}
        <Row href="/admin/pages?view=facts" Mark={Clock} title="Phone, address and hours">
          <span>Change them once and they change everywhere on your site.</span>
        </Row>
      </ul>
    </div>
  );
}
