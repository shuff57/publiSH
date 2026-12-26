// The makers directory's parts (app/makers, lib/market.ts), in publiSH's look. Server components only: no script.
// A hosted shop's photos load straight from its own site (custom-worker.js widens img-src on these pages only); a free
// card's come from publiSH itself (/makers/photo). Plain <img>: next/image would send them through /api/images, which
// publiSH's Worker doesn't have. "Made together" credits (lib/credits.ts) show as a badge on a maker's card, "Made with"
// on the seller's piece, and a "Pieces I helped make" row on the partner's page; only accepted ones ever reach here.
import Link from 'next/link';
import type { Metadata } from 'next';
import PublishChrome from './PublishChrome';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { themeCss } from '@/lib/site-theme';
import { CRAFTS, craftOf, makerPath, type CraftSlug } from '@/lib/market-crafts';
import type { Maker, MakerPiece } from '@/lib/market';
import type { ShownCredit } from '@/lib/credits';
import styles from './Makers.module.css';

const ORIGIN = 'https://publish.lefthanddev.com';

/** `index` false: the page stays reachable but asks search engines to leave it out (the directory while it has too few makers: lib/makers-menu.ts). */
export function makersMetadata(title: string, description: string, path: string, index = true): Metadata {
  return {
    title,
    description,
    ...(index ? {} : { robots: { index: false, follow: true } }),
    alternates: { canonical: `${ORIGIN}${path}` },
    openGraph: { title: `${title} | publiSH`, description, url: `${ORIGIN}${path}`, siteName: 'publiSH', type: 'website' },
  };
}

/** `makers`: whether the top menu shows its Makers link (lib/makers-menu.ts makersLink). */
export function MakersShell({ makers, children }: { makers: boolean; children: React.ReactNode }) {
  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <PublishChrome current="/makers" makers={makers}>{children}</PublishChrome>
    </>
  );
}

export function CraftChips({ counts, current }: { counts: Partial<Record<CraftSlug, number>>; current?: CraftSlug }) {
  const all = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  // Nine chips that all say 0 are noise: show them once somebody is listed (the empty note below stays).
  if (all === 0) return null;
  return (
    <nav aria-label="Crafts">
      <ul className={styles.chips}>
        <li>
          <Link href="/makers" aria-current={!current ? 'page' : undefined}>
            All <span>{all}</span>
          </Link>
        </li>
        {CRAFTS.map((c) => (
          <li key={c.slug}>
            <Link href={`/makers/${c.slug}`} aria-current={current === c.slug ? 'page' : undefined}>
              {c.label} <span>{counts[c.slug] ?? 0}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const initial = (name: string) => (name.trim()[0] ?? '·').toUpperCase();

function MakerCard({ m, together }: { m: Maker; together: boolean }) {
  const photo = m.portrait || m.pieces[0]?.photo || '';
  return (
    <li className={styles.card}>
      <div className={styles.shot}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a photo on the maker's own site
          <img src={photo} alt="" width={800} height={600} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        ) : (
          <span className={styles.blank} aria-hidden="true">{initial(m.name)}</span>
        )}
      </div>
      <h3 className={styles.cardName}>
        <Link href={makerPath(m.slug)}>{m.name}</Link>
      </h3>
      <p className={styles.meta}>
        {craftOf(m.craft)?.label ?? 'Other'}
        {m.town && ` · ${m.town}`}
        {m.pieces.length > 0 && ` · ${m.pieces.length} ${m.pieces.length === 1 ? 'piece' : 'pieces'}`}
      </p>
      {together && <p className={styles.badge}>Made together</p>}
      {m.blurb && <p className={styles.blurb}>{m.blurb}</p>}
    </li>
  );
}

/** The makers with a credit that shows, as seller or partner (the grid's "Made together" badge). */
export const togetherIds = (credits: ShownCredit[]): ReadonlySet<number> => new Set(credits.flatMap((c) => [c.seller.id, c.partner.id]));

export function MakerGrid({ makers, craft, together = new Set() }: { makers: Maker[]; craft?: CraftSlug; together?: ReadonlySet<number> }) {
  if (!makers.length) {
    // The whole directory empty: ask makers in (app/makers/join). A craft page keeps its own note.
    if (!craft) {
      return (
        <div className={styles.empty}>
          <p>
            No makers listed yet. Are you a maker? <Link href="/makers/join">List your work</Link>.
          </p>
        </div>
      );
    }
    return (
      <div className={styles.empty}>
        <p>{`No ${craftOf(craft)?.who ?? 'makers'} are listed yet.`}</p>
        <p>
          We review listings before they appear. <Link href="/makers">See every craft</Link>
        </p>
      </div>
    );
  }
  return (
    <section aria-labelledby="makers-list">
      {/* Heard, not seen: the cards' names are h3s, so the page's headings go h1, h2, h3 without a skip. */}
      <h2 id="makers-list" className="sr-only">Listed makers</h2>
      <ul className={styles.grid}>
        {makers.map((m) => (
          <MakerCard key={m.id} m={m} together={together.has(m.id)} />
        ))}
      </ul>
    </section>
  );
}

/** The three promises (docs: makers directory design), short. The full wording is on /makers/about. */
export const PROMISES = [
  {
    title: 'Made by a real person',
    short: 'Every shop here is a real maker, and we look at each one before it is listed. Makers say what tools they use, AI included.',
  },
  {
    title: 'Your work is not training data',
    short: 'We don’t train AI on anything listed here, and we don’t sell or license it to anyone for that.',
  },
  {
    title: 'You buy from the maker',
    short: 'Every piece links to the maker’s own shop. You pay them there, and the directory takes no cut.',
  },
] as const;

export function Promises() {
  return (
    <section className={styles.promises} aria-labelledby="promises-title">
      <h2 id="promises-title" className={styles.promisesTitle}>Three promises</h2>
      <ol className={styles.promiseList}>
        {PROMISES.map((p) => (
          <li key={p.title} className={styles.promise}>
            <h3>{p.title}</h3>
            <p>{p.short}</p>
          </li>
        ))}
      </ol>
      <p className={styles.more}>
        <Link href="/makers/about">How the makers market works →</Link>
      </p>
    </section>
  );
}

export function formatPrice(cents: number | null, currency: string): string | null {
  if (cents === null) return null;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
  } catch {
    return null;
  }
}

export const shopHost = (url: string) => url.replace(/^https:\/\//, '').replace(/\/$/, '');

/** A link's host name ("www.etsy.com"), or the fallback when it can't be read. */
const hostOf = (url: string, fallback: string) => {
  try {
    return new URL(url).host;
  } catch {
    return fallback;
  }
};

/**
 * Whether a credit is on this piece of the seller's: a card piece by its photo (lib/credits.ts reads a card credit's
 * photo from the card's own piece row, so it is the same address), a hosted shop's by its link.
 */
const creditOn = (c: ShownCredit, p: MakerPiece) => (c.ref.kind === 'card' ? c.photo === p.photo : c.url === p.url);

/** "Made with A and B", each linking to the partner's page on the directory. */
function MadeWith({ credits }: { credits: ShownCredit[] }) {
  if (!credits.length) return null;
  return (
    <div className={styles.madeWith}>
      <span className={styles.badge}>Made together</span>
      <span>
        Made with{' '}
        {credits.map((c, i) => (
          <span key={c.id}>
            {i > 0 && (i === credits.length - 1 ? ' and ' : ', ')}
            <Link href={makerPath(c.partner.slug)}>{c.partner.name}</Link>
          </span>
        ))}
      </span>
    </div>
  );
}

export function MakerView({ m, credits = [] }: { m: Maker; credits?: ShownCredit[] }) {
  const craft = craftOf(m.craft);
  const host = shopHost(m.shopUrl);
  const photo = m.portrait || m.pieces[0]?.photo || '';
  const sold = credits.filter((c) => c.seller.id === m.id);
  const helped = credits.filter((c) => c.partner.id === m.id);
  // A credited piece the card doesn't show among its few (a hosted shop sends 8 at most) is shown after them.
  const extra = sold.filter((c) => !m.pieces.some((p) => creditOn(c, p)));
  const extraPieces = [...new Map(extra.map((c) => [`${c.url} ${c.photo}`, { name: c.pieceName, priceCents: null, currency: 'USD', photo: c.photo, url: c.url } as MakerPiece])).values()];
  const pieces = [...m.pieces, ...extraPieces];
  return (
    <div className={styles.wrap}>
      <p className={styles.back}>
        <Link href="/makers">← All makers</Link>
        {craft && (
          <>
            {' · '}
            <Link href={`/makers/${craft.slug}`}>{craft.label}</Link>
          </>
        )}
      </p>
      <article className={styles.maker} aria-labelledby="maker-name">
        <div className={styles.portrait}>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a photo on the maker's own site
            <img src={photo} alt={m.portrait ? `${m.name}’s maker photo` : ''} width={800} height={1000} decoding="async" referrerPolicy="no-referrer" />
          ) : (
            <span className={styles.blank} aria-hidden="true">{initial(m.name)}</span>
          )}
        </div>
        <div className={styles.makerBody}>
          <p className={styles.eyebrow}>
            {craft?.label ?? 'Other'}
            {m.town && ` · ${m.town}`}
          </p>
          <h1 id="maker-name" className={styles.title}>{m.name}</h1>
          {m.blurb && <p className={styles.story}>{m.blurb}</p>}
          {m.toolsNote && (
            <dl className={styles.tools}>
              <dt>How it’s made</dt>
              <dd>{m.toolsNote}</dd>
            </dl>
          )}
          <div className={styles.visit}>
            <a href={m.shopUrl} className="btn" rel="noopener">Visit the shop</a>
            <p className={styles.fine}>You buy on {host}, from the maker.</p>
          </div>
          {m.kind === 'card' && (
            <p className={styles.fine}>
              <Link href="/join" style={{ color: 'var(--text)', textDecoration: 'underline', textUnderlineOffset: 3, fontWeight: 600 }}>
                Move your shop to publiSH →
              </Link>
              <br />
              Is this your card? <Link href="/makers/new" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>Edit it</Link>.
            </p>
          )}
        </div>
      </article>
      {pieces.length > 0 && (
        <section aria-labelledby="pieces-title">
          <h2 id="pieces-title" className={styles.piecesTitle}>A few pieces</h2>
          <ul className={styles.pieces}>
            {pieces.map((p, i) => {
              const price = formatPrice(p.priceCents, p.currency);
              return (
                <li key={i} className={styles.piece}>
                  <div className={styles.shot}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a photo on the maker's own site */}
                    <img src={p.photo} alt="" width={600} height={600} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                  </div>
                  <h3 className={styles.pieceName}>
                    <a href={p.url} rel="noopener">
                      {p.name}
                      <span className="sr-only"> on {hostOf(p.url, host)}</span>
                    </a>
                  </h3>
                  {price && <p className={styles.price}>{price}</p>}
                  <MadeWith credits={sold.filter((c) => creditOn(c, p))} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {helped.length > 0 && (
        <section aria-labelledby="helped-title">
          <h2 id="helped-title" className={styles.piecesTitle}>Pieces I helped make</h2>
          <ul className={styles.pieces}>
            {helped.map((c) => (
              <li key={c.id} className={styles.piece}>
                <div className={styles.shot}>
                  {c.photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- a photo served by publiSH
                    <img src={c.photo} alt="" width={600} height={600} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                  )}
                </div>
                <h3 className={styles.pieceName}>
                  <a href={c.url} rel="noopener">
                    {c.pieceName}
                    <span className="sr-only"> on {hostOf(c.url, 'the seller’s shop')}</span>
                  </a>
                </h3>
                <p className={styles.soldBy}>
                  Sold by <Link href={makerPath(c.seller.slug)}>{c.seller.name}</Link>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export { styles as makersStyles };
