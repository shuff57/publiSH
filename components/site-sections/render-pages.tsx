// How each page's own part looks: the piece layout (photos and Add to cart, reviews, more from the
// menu), the past menu card, the list of menus, the Bespoke page, and the fixed part of the cart,
// checkout, account and policy pages. Same markup and styles as before the page builder.
import Link from '@/components/SiteLink';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import WantedWay from '@/components/WantedWay';
import ContactEmbed from '@/components/ContactEmbed';
import MenuCard from '@/components/menu/MenuCard';
import Photo from '@/components/Photo';
import Stars from '@/components/Stars';
import ShareButtons from '@/components/ShareButtons';
import Editable from '@/components/builder/Editable';
import type { ListItem, Section } from '@/lib/builder/types';
import { storyAfter } from '@/lib/catalog-types';
import { menuPrice } from '@/lib/format';
import Price from '@/components/Price';
import { PIECE_MORE_PLAIN } from '@/lib/shop-words';
import PieceGallery from '@/app/piece/[slug]/PieceGallery';
import PieceBuy from '@/app/piece/[slug]/PieceBuy';
import piece from '@/app/piece/[slug]/piece.module.css';
import menuPage from '@/app/menus/[slug]/menu.module.css';
import menusPage from '@/app/menus/menus.module.css';
import bespoke from '@/app/custom/custom.module.css';
import VisitUs, { VisitHours } from '@/components/VisitUs';
import type { PageCtx } from './context';
import Product from '@/components/storefront/drop/Product';
import { pieceOfferLine } from '@/lib/checkout/offers';
import s from './sections.module.css';

export interface PartProps {
  sec: Section;
  ctx: PageCtx;
  editing: boolean;
}

const str = (sec: Section, key: string) => (typeof sec.content[key] === 'string' ? (sec.content[key] as string) : '');
const count = (n: number, items: [string, string] = ['piece', 'pieces']) => `${n} ${n === 1 ? items[0] : items[1]}`;

/** In the editor's preview, in place of a part only the real page can show. */
function Stand({ children }: { children: React.ReactNode }) {
  return (
    <div className="site-container" style={{ padding: '48px 0' }}>
      <p className={s.empty}>{children}</p>
    </div>
  );
}

export function Core({ ctx, editing }: PartProps) {
  if (ctx.core) return <>{ctx.core}</>;
  return editing ? <Stand>{ctx.coreLabel ?? 'This page’s own part'}. It stays as it is; add sections above or below it.</Stand> : null;
}

export function PieceMain({ sec, ctx, editing }: PartProps) {
  const p = ctx.piece;
  if (!p) return editing ? <Stand>A piece shows here. Add a piece in Pieces to see this layout with it.</Stand> : null;
  if (ctx.drop) return <Product sec={sec} ctx={ctx} editing={editing} />;
  const { piece: pc, menu } = p;
  const shipping = str(sec, 'shipping');
  // The short line is right above: a story that begins with the same words goes on from there.
  const about = p.plain ? storyAfter(pc.short, pc.story) : pc.story.trim();
  return (
    <div className={`site-container ${piece.page}`}>
      <Link href={p.menuHref} className={piece.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> {p.menuLabel ?? menu.title}
      </Link>
      <div className={`${piece.grid} ${sec.layout.imageSide === 'right' ? s.pieceFlip : ''}`}>
        <PieceGallery images={pc.images} name={pc.name} />
        <div className={piece.details}>
          <p className={piece.course}>{pc.course}</p>
          <h1 className={piece.title}>{pc.name}</h1>
          {(p.rating || p.soldCount >= p.soldMin) && (
            <p className={piece.proof}>
              {p.rating && (
                <a href="#reviews" className={piece.proofLink}>
                  <Stars value={p.rating.average} count={p.rating.count} />
                </a>
              )}
              {p.soldCount >= p.soldMin && <span>{p.soldCount} sold</span>}
            </p>
          )}
          <p className={piece.short}>{pc.short}</p>
          {p.madeWith && p.madeWith.length > 0 && (
            <p className={piece.madeWith}>
              Made with{' '}
              {p.madeWith.map((m, i) => (
                <span key={m.href}>
                  {i > 0 && (i === p.madeWith!.length - 1 ? ' and ' : ', ')}
                  <a href={m.href} rel="noopener">{m.name}</a>
                </span>
              ))}
            </p>
          )}
          <PieceBuy piece={pc} available={p.available} stock={p.stock} />
          {p.offers && p.offers.length > 0 && (
            // The shop's automatic discounts that cover this piece (lib/checkout/offers.ts): a quiet line; one comes off.
            <p className={piece.offers}>{pieceOfferLine(p.offers)}</p>
          )}
          {p.firstOrder && <p className={piece.offers}>{p.firstOrder}</p>}
          {ctx.share?.inline && <ShareButtons target={ctx.share.target} label="Share" preview={editing || ctx.share.preview} />}
          {sec.content.showInfo !== false && (
            <div className={piece.info}>
              {/* Nothing written: no empty part to open. */}
              {(about || editing) && <details open>
                <summary>{p.plain ? 'About it' : 'About this piece'}</summary>
                <p>{editing || about === pc.story.trim() ? pc.story : about}</p>
              </details>}
              {(!p.plain || pc.material || pc.care) && <details>
                <summary>Material and care</summary>
                <p>{[pc.material, pc.care].filter(Boolean).join('. ') || 'Ask the maker about materials and care.'}</p>
              </details>}
              {(shipping || editing) && (
                <details open={editing || undefined}>
                  <summary>Shipping and pickup</summary>
                  <Editable sid={sec.id} path="shipping" value={shipping} mode="rich" as="div" placeholder="Shipping and pickup text" />
                </details>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PieceReviews({ sec, ctx, editing }: PartProps) {
  const p = ctx.piece;
  if (!p || (p.reviews.length === 0 && !p.reviewHref)) {
    return editing ? <Stand>Reviews of the piece show here once buyers leave them.</Stand> : null;
  }
  return (
    <section id="reviews" className={`site-container ${piece.reviews}`} aria-labelledby={`${sec.id}-title`}>
      <div className={piece.reviewsHead}>
        <Editable sid={sec.id} path="title" value={str(sec, 'title')} as="h2" id={`${sec.id}-title`} className={piece.moreTitle} placeholder="Heading" />
        {p.rating && <Stars value={p.rating.average} count={p.rating.count} size={16} />}
        {p.reviewHref && <Link href={p.reviewHref} className="btn-outline">Write a review</Link>}
      </div>
      <ul className={piece.reviewList}>
        {p.reviews.map((r) => (
          <li key={r.id} className={piece.review}>
            <div className={piece.reviewMeta}>
              <Stars value={r.rating} />
              <span className={piece.reviewName}>{r.name}</span>
              <span className={piece.verified}>Verified buyer</span>
              <time dateTime={r.date.replace(' ', 'T')}>
                {new Date(`${r.date.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
              </time>
            </div>
            {r.comment && <p className={piece.reviewText}>{r.comment}</p>}
            {r.photo && (
              // A buyer's photo the shop approved (lib/review-photos.ts), served by its own route; never through the image loader.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={r.photo} alt={`${r.name}’s photo of ${p.piece.name}`} width={240} height={240} loading="lazy" decoding="async" className={piece.reviewPhoto} />
            )}
            {r.hiddenReason && <p className={piece.reviewHidden}>Words removed: {r.hiddenReason.toLowerCase()}.</p>}
            {r.makerReply && (
              <p className={piece.reviewReply}>
                <span>The maker:</span> {r.makerReply}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PieceMore({ sec, ctx, editing }: PartProps) {
  const p = ctx.piece;
  if (!p || p.others.length === 0) return editing ? <Stand>Other pieces from the same menu show here.</Stand> : null;
  return (
    <section className={piece.more} aria-labelledby={`${sec.id}-title`}>
      <div className="site-container">
        <h2 id={`${sec.id}-title`} className={piece.moreTitle}>
          <Editable sid={sec.id} path="prefix" value={str(sec, 'prefix')} placeholder="Also on" />{str(sec, 'prefix').trim() !== PIECE_MORE_PLAIN && <> {p.menu.title}</>}
        </h2>
        <ul className={piece.moreGrid}>
          {p.others.map((o) => (
            <li key={o.slug}>
              <Link href={`/piece/${o.slug}`} className={piece.moreTile}>
                <Photo src={o.images[0]} alt={o.name} ratio="4 / 5" sizes="(max-width: 860px) 50vw, 30vw" zoom />
                <span className={piece.moreText}>
                  <span className={piece.moreName}>{o.name}</span>
                  <span><Price piece={o} format={menuPrice} /></span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function PastMenuCard({ sec, ctx, editing }: PartProps) {
  const m = ctx.pastMenu;
  if (!m) return editing ? <Stand>A past menu shows here once a menu is marked past.</Stand> : null;
  const after = str(sec, 'after');
  return (
    <div className={`site-container ${menuPage.page}`}>
      <Link href="/menus" className={menuPage.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> Past menus
      </Link>
      <MenuCard view={m.view} headingLevel={1} ratings={m.ratings} />
      {(after || editing) && <Editable sid={sec.id} path="after" value={after} mode="rich" as="div" pClassName={menuPage.after} placeholder="Text under the card (optional)" />}
    </div>
  );
}

export function MenusIndex({ sec, ctx, editing }: PartProps) {
  const menus = ctx.menus ?? [];
  const current = menus.find((m) => m.status === 'current');
  const past = menus.filter((m) => m.status === 'past');
  const intro = str(sec, 'intro');
  return (
    <div className={`site-container ${menusPage.page}`}>
      <header className={menusPage.head}>
        <Editable sid={sec.id} path="title" value={str(sec, 'title')} as="h1" className={menusPage.title} placeholder="Heading" />
        {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={menusPage.intro} placeholder="Text under the heading" />}
      </header>
      {current && (
        <Link href="/#menu" className={menusPage.current} style={{ ['--season' as string]: current.accent }}>
          <div className={menusPage.currentImage}>
            <Photo src={current.cover} alt="" sizes="(max-width: 860px) 100vw, 60vw" zoom />
          </div>
          <div className={menusPage.currentText}>
            <span className={menusPage.badge}>Served now</span>
            <span className={menusPage.currentTitle}>{current.title}</span>
            <span className={menusPage.meta}>
              {current.served}. {count(current.pieceCount, ctx.items)}.
            </span>
          </div>
        </Link>
      )}
      {past.length === 0 ? (
        <p className={menusPage.empty}>{str(sec, 'empty')}</p>
      ) : (
        <ul className={menusPage.list}>
          {past.map((m) => (
            <li key={m.slug}>
              <Link href={`/menus/${m.slug}`} className={menusPage.card} style={{ ['--season' as string]: m.accent }}>
                <div className={menusPage.cardImage}>
                  <Photo src={m.cover} alt="" sizes="(max-width: 860px) 100vw, 33vw" zoom />
                </div>
                <span className={menusPage.cardTitle}>{m.title}</span>
                <span className={menusPage.meta}>
                  {m.served}. {count(m.pieceCount, ctx.items)}.
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BespokeIntro({ sec, ctx, editing }: PartProps) {
  const steps = Array.isArray(sec.content.steps) ? (sec.content.steps as ListItem[]) : [];
  const intro = str(sec, 'intro');
  // Step titles as (defs.ts): headings unless set to plain words, which leave out an empty title for visitors.
  const plain = str(sec, 'stepTitles') === 'p';
  return (
    <div className={`site-container ${bespoke.page}`}>
      <div className={`${bespoke.grid} ${ctx.visit ? (sec.layout.imageSide === 'left' ? `${bespoke.withVisit} ${bespoke.withVisitFlip}` : bespoke.withVisit) : ''} ${sec.layout.imageSide === 'left' ? s.bespokeFlip : ''}`}>
        <header className={bespoke.head}>
          {ctx.wanted ? (
            // Someone ordering reads about the order, not "Contact" and "Have a question?".
            <>
              <h1 className={`${bespoke.title} ${bespoke.orderTitle}`}>Ask to buy this</h1>
              <p className={bespoke.intro}>Tell us who you are and how you want to get it. We write back by email.</p>
            </>
          ) : (
            <>
              <Editable sid={sec.id} path="title" value={str(sec, 'title')} as="h1" className={bespoke.title} placeholder="Heading" />
              {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={bespoke.intro} placeholder="Text under the heading" />}
            </>
          )}
          {ctx.visit && <VisitUs info={ctx.visit} />}
          {steps.length > 0 && (
            <ol className={bespoke.steps}>
              {steps.map((st, i) => (
                <li key={i} data-item={`steps.${i}`}>
                  {(!plain || editing || String(st.title ?? '')) && (
                    <Editable sid={sec.id} path={`steps.${i}.title`} value={String(st.title ?? '')} as={plain ? 'p' : 'h2'} className={bespoke.stepTitle} placeholder="Step" />
                  )}
                  <Editable sid={sec.id} path={`steps.${i}.text`} value={String(st.text ?? '')} as="p" mode="inline" className={bespoke.stepText} placeholder="What happens" />
                </li>
              ))}
            </ol>
          )}
        </header>
        <div id="form" className={bespoke.formWrap}>
          {/* The form under its own heading when the page has no steps, so a link straight to it says where it landed. */}
          {steps.length === 0 && <h2 className={`${bespoke.formTitle} plain-only`}>{ctx.wanted ? 'You are asking for' : 'Send a message'}</h2>}
          {ctx.wanted && (
            <div className={`${bespoke.wanted} plain-only`} data-wanted="">
              {ctx.wanted.image && <span className={bespoke.wantedPhoto}><Photo src={ctx.wanted.image} alt="" sizes="96px" /></span>}
              <p>
                <Link href={ctx.wanted.href}>{ctx.wanted.name}</Link>
                <strong>{ctx.wanted.price}{ctx.wanted.was && <> <s className="was-price"><span className="sr-only">Was </span>{ctx.wanted.was}</s></>}{ctx.wanted.choices && `, ${ctx.wanted.choices}`}</strong>
                <span>You don’t pay now. We write back with how to pay.</span>
              </p>
            </div>
          )}
          {ctx.wanted && <div className="plain-only"><WantedWay /></div>}
          {/* A new form when it is about something else: never the last one's thank-you, or its button. */}
          <ContactEmbed key={`${ctx.wanted ? 'buy' : 'ask'}:${ctx.bespokePrefill ?? ''}`} message={ctx.bespokePrefill ?? ''} button={ctx.wanted ? 'Ask to buy this' : undefined} next={ctx.next} />
        </div>
        {ctx.visit && <div className={bespoke.hours}><VisitHours hours={ctx.visit.hours} /></div>}
      </div>
    </div>
  );
}
