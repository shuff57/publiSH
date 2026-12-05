// How each 3D4U section looks. Used by the real pages (server-rendered) and by the editor's preview
// (client), so nothing here may load data: shop data comes in as props (lib/site-pages.ts).
import { Fragment } from 'react';
import Link from 'next/link';
import { ArrowRight } from '@phosphor-icons/react/dist/ssr';
import ContactEmbed from '@/components/ContactEmbed';
import MenuCard from '@/components/menu/MenuCard';
import Photo from '@/components/Photo';
import ScrollReveal from '@/components/ScrollReveal';
import Stars from '@/components/Stars';
import Editable from '@/components/builder/Editable';
import { RATIO_CSS } from '@/lib/builder/layout';
import { focusKey, focusPosition, type LinkValue, type ListItem, type PageDoc, type Section } from '@/lib/builder/types';
import { stockShort } from '@/lib/catalog-format';
import type { Piece } from '@/lib/catalog-types';
import { menuPrice } from '@/lib/format';
import { embedUrl, parseVideo } from '@/lib/video';
import { parsePin } from '@/lib/map';
import type { ShopData } from '@/lib/site-pages';
import { HEADING_FIELD, OWNS_H1 } from './defs';
import type { PageCtx } from './context';
import { BespokeIntro, Core, MenusIndex, PastMenuCard, PieceMain, PieceMore, PieceReviews, type PartProps } from './render-pages';
import VideoPlayer from './VideoPlayer';
import MapView from './MapViewLazy';
import s from './sections.module.css';

interface Props {
  sec: Section;
  shop: ShopData;
  /** 1 for the page's main heading, 2 otherwise. */
  level: 1 | 2;
  /** In the editor's preview: show empty states and placeholders. */
  editing: boolean;
  /** The page's own data: the piece, the past menu, the fixed part (see context.ts). */
  ctx: PageCtx;
}

const str = (sec: Section, key: string) => (typeof sec.content[key] === 'string' ? (sec.content[key] as string) : '');
const lnk = (sec: Section, key: string) => (sec.content[key] as LinkValue | undefined) ?? { label: '', href: '' };
const list = (sec: Section, key: string) => (Array.isArray(sec.content[key]) ? (sec.content[key] as ListItem[]) : []);
/** A photo field's focus point as CSS object-position (lib/builder/types.ts focusKey). */
const focusOf = (o: Record<string, unknown>, key = 'image') => focusPosition(o[focusKey(key)]);
const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

// ── Frame: spacing, background and width, shared by every section ────────────────────────────

const PAD: Record<string, [number, number]> = { none: [0, 0], S: [48, 48], M: [96, 96], L: [120, 120] };
// Some sections were designed with their own rhythm; these keep the original pages pixel-close.
const PAD_BY_TYPE: Record<string, Record<string, [number, number]>> = {
  hero: { S: [24, 40], M: [40, 72], L: [56, 104] },
  menuHero: { S: [24, 40], M: [40, 72], L: [56, 104] },
  menuCard: { M: [72, 88], L: [96, 120] },
  features: { L: [100, 108] },
  guestBook: { M: [88, 96] },
  pieceGallery: { M: [24, 120] },
  imageText: { M: [48, 116] },
  pastMenus: { L: [112, 120] },
};

function Frame({ sec, children, id, label, contained = true }: { sec: Section; children: React.ReactNode; id?: string; label?: string; contained?: boolean }) {
  const { spacing = 'M', tone = 'plain', width = 'wide', align } = sec.layout;
  const [pt, pb] = PAD_BY_TYPE[sec.type]?.[spacing] ?? PAD[spacing] ?? PAD.M;
  return (
    <section
      id={id}
      aria-label={label}
      className={cx(s.section, s[`tone-${tone}`], align === 'center' && s.center)}
      style={{ ['--pt' as string]: `${pt}px`, ['--pb' as string]: `${pb}px` }}
    >
      {contained ? <div className={cx('site-container', s[`w-${width}`])}>{children}</div> : children}
    </section>
  );
}

function Heading({ level, sec, path = 'title', className, id }: { level: 1 | 2; sec: Section; path?: string; className?: string; id?: string }) {
  return <Editable sid={sec.id} path={path} value={str(sec, path)} as={level === 1 ? 'h1' : 'h2'} className={className} id={id} placeholder="Heading" />;
}

function Buttons({ sec, keys, className }: { sec: Section; keys: [string, string]; className?: string }) {
  const [a, b] = keys.map((k) => lnk(sec, k));
  const shown = [a, b].filter((l) => l.label && l.href);
  if (!shown.length) return null;
  return (
    <div className={cx(s.buttons, className)}>
      {a.label && a.href && (
        <Link href={a.href} className="btn">
          <Editable sid={sec.id} path={`${keys[0]}.label`} value={a.label} />
        </Link>
      )}
      {b.label && b.href && (
        <Link href={b.href} className={a.label && a.href ? 'btn-outline' : 'btn'}>
          <Editable sid={sec.id} path={`${keys[1]}.label`} value={b.label} />
        </Link>
      )}
    </div>
  );
}

function TextLink({ sec, path, value }: { sec: Section; path: string; value: LinkValue }) {
  if (!value.label || !value.href) return null;
  return (
    <Link href={value.href} className={s.textLink}>
      <Editable sid={sec.id} path={`${path}.label`} value={value.label} /> <ArrowRight size={16} weight="light" aria-hidden="true" />
    </Link>
  );
}

/** A note in the editor where a shop section has nothing to show yet. Visitors see nothing. */
function Empty({ sec, editing, children }: { sec: Section; editing: boolean; children: React.ReactNode }) {
  if (!editing) return null;
  return (
    <Frame sec={sec}>
      <p className={s.empty}>{children}</p>
    </Frame>
  );
}

// ── Content sections ─────────────────────────────────────────────────────────────────────────

function Hero({ sec, level, editing }: Props) {
  const { imageSide = 'right', height = 'L', photo = 'beside' } = sec.layout;
  const image = str(sec, 'image');
  const eyebrow = str(sec, 'eyebrow');
  const text = str(sec, 'text');
  if (image && photo === 'behind') {
    // The photo fills the width with a dark wash over it; the words sit on top in light colours on
    // every palette, so they stay readable whatever the photo is.
    return (
      <Frame sec={sec} contained={false}>
        <div className={cx(s.heroBehind, s[`hb-${height}`])}>
          <Photo src={image} alt={str(sec, 'imageAlt')} priority={level === 1} sizes="100vw" focus={focusOf(sec.content)} className={s.heroBehindPhoto} />
          <div className={cx('site-container', s.heroBehindCopy)}>
            {(eyebrow || editing) && <Editable sid={sec.id} path="eyebrow" value={eyebrow} as="p" className={s.eyebrow} placeholder="Small line above" />}
            <Heading level={level} sec={sec} className={s.heroTitle} />
            {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.heroSub} placeholder="A line or two" />}
            <Buttons sec={sec} keys={['primary', 'secondary']} />
          </div>
        </div>
      </Frame>
    );
  }
  return (
    <Frame sec={sec}>
      <div className={cx(s.heroGrid, image ? s[`h-${height}`] : s.heroSolo, imageSide === 'left' && s.flip)}>
        <div className={s.heroCopy}>
          {(eyebrow || editing) && <Editable sid={sec.id} path="eyebrow" value={eyebrow} as="p" className={s.eyebrow} placeholder="Small line above" />}
          <Heading level={level} sec={sec} className={s.heroTitle} />
          {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.heroSub} placeholder="A line or two" />}
          <Buttons sec={sec} keys={['primary', 'secondary']} />
        </div>
        {image && (
          <div className={s.heroImage}>
            <Photo src={image} alt={str(sec, 'imageAlt')} priority={level === 1} sizes="(max-width: 860px) 100vw, 58vw" focus={focusOf(sec.content)} />
          </div>
        )}
      </div>
    </Frame>
  );
}

function Text({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  return (
    <Frame sec={sec}>
      <div className={cx(s.text, s[`size-${sec.layout.textSize ?? 'M'}`])}>
        {(title || editing) && <Heading level={level} sec={sec} className={s.sectionTitle} />}
        <Editable sid={sec.id} path="body" value={str(sec, 'body')} mode="rich" as="div" pClassName={s.body} placeholder="Write here" />
        <TextLink sec={sec} path="link" value={lnk(sec, 'link')} />
      </div>
    </Frame>
  );
}

function ImageText({ sec, level, editing }: Props) {
  const { imageSide = 'left', ratio = 'portrait', valign = 'center' } = sec.layout;
  const image = str(sec, 'image');
  const lede = str(sec, 'lede');
  const body = str(sec, 'body');
  const big = level === 1;
  return (
    <Frame sec={sec}>
      <div className={cx(s.split, valign === 'top' && s.splitTop, imageSide === 'right' && s.flip, !image && !editing && s.splitSolo)}>
        {(image || editing) && (
          <ScrollReveal from={imageSide === 'right' ? 'right' : 'left'} className={s.splitImage}>
            <Photo src={image} alt={str(sec, 'imageAlt')} ratio={RATIO_CSS[ratio]} priority={big} sizes="(max-width: 860px) 100vw, 42vw" focus={focusOf(sec.content)} />
          </ScrollReveal>
        )}
        <ScrollReveal className={s.splitCopy}>
          <Heading level={level} sec={sec} className={big ? s.pageTitle : s.splitTitle} />
          {(lede || editing) && <Editable sid={sec.id} path="lede" value={lede} as="p" mode="multi" className={s.lede} placeholder="Opening line (optional)" />}
          {(body || editing) && <Editable sid={sec.id} path="body" value={body} mode="rich" as="div" className={s.splitBody} pClassName={s.body} placeholder="Text" />}
          <TextLink sec={sec} path="link" value={lnk(sec, 'link')} />
        </ScrollReveal>
      </div>
    </Frame>
  );
}

function Features({ sec, level, editing }: Props) {
  const { columns = '3', ratio = 'landscape', rhythm = 'even' } = sec.layout;
  const items = list(sec, 'items');
  const title = str(sec, 'title');
  const n = Number(columns);
  const List = sec.content.numbered ? 'ol' : 'ul';
  const titleId = `${sec.id}-title`;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} id={titleId} />}
      <List className={cx(s.features, rhythm === 'stepped' && s.stepped)} data-cols={columns} aria-labelledby={title ? titleId : undefined}>
        {items.map((it, i) => {
          const image = typeof it.image === 'string' ? it.image : '';
          const text = typeof it.text === 'string' ? it.text : '';
          return (
            <li key={i} data-item={`items.${i}`} style={{ ['--k' as string]: i % n }}>
              <ScrollReveal delay={(i % n) * 80}>
                {image && <Photo src={image} alt="" ratio={RATIO_CSS[ratio]} sizes={`(max-width: 860px) 100vw, ${Math.round(100 / n)}vw`} focus={focusOf(it)} />}
                <Editable sid={sec.id} path={`items.${i}.title`} value={String(it.title ?? '')} as="h3" className={cx(s.featureTitle, image && s.featureTitleImg)} placeholder="Title" />
                {(text || editing) && <Editable sid={sec.id} path={`items.${i}.text`} value={text} as="p" mode="multi" className={s.featureText} placeholder="Text" />}
                <TextLink sec={sec} path={`items.${i}.link`} value={(it.link as LinkValue) ?? { label: '', href: '' }} />
              </ScrollReveal>
            </li>
          );
        })}
      </List>
    </Frame>
  );
}

function Gallery({ sec, level, editing }: Props) {
  const { columns = '3', ratio = 'portrait' } = sec.layout;
  // Keep each photo's place in the full list: editing and moving refer to it.
  const photos = list(sec, 'photos')
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => typeof p.image === 'string' && p.image);
  const title = str(sec, 'title');
  if (!photos.length && !editing) return null;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} />}
      {photos.length === 0 ? (
        <p className={s.empty}>Add photos in the panel on the right.</p>
      ) : (
        <ul className={s.gallery} data-cols={columns}>
          {photos.map(({ p, i }) => (
            <li key={i} data-item={`photos.${i}`}>
              <figure className={s.galleryItem}>
                <Photo src={p.image as string} alt={String(p.alt ?? '')} ratio={RATIO_CSS[ratio]} sizes={`(max-width: 860px) 50vw, ${Math.round(100 / Number(columns))}vw`} focus={focusOf(p)} />
                {(p.caption || editing) && (
                  <figcaption>
                    <Editable sid={sec.id} path={`photos.${i}.caption`} value={String(p.caption ?? '')} placeholder="Caption (optional)" />
                  </figcaption>
                )}
              </figure>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

function Video({ sec, level, editing }: Props) {
  const url = str(sec, 'url');
  const video = url ? parseVideo(url) : null;
  const title = str(sec, 'title');
  const caption = str(sec, 'caption');
  if (!video && !editing) return null;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.videoHead)} />}
      {video ? (
        <VideoPlayer key={embedUrl(video)} video={video} title={title} cover={str(sec, 'cover')} focus={focusOf(sec.content, 'cover')} tall={sec.content.shape === 'tall'} />
      ) : (
        <p className={s.empty}>{url ? 'This link cannot be played here. Paste a YouTube or Vimeo link in the panel on the right.' : 'Paste a YouTube or Vimeo link in the panel on the right.'}</p>
      )}
      {(caption || editing) && <Editable sid={sec.id} path="caption" value={caption} as="p" mode="multi" className={s.videoCaption} placeholder="Caption (optional)" />}
    </Frame>
  );
}

function Quote({ sec, editing }: Props) {
  const text = str(sec, 'text');
  const cite = str(sec, 'cite');
  const left = sec.layout.align === 'left';
  return (
    <Frame sec={sec}>
      <ScrollReveal>
        {(text || editing) && (
          <figure className={cx(s.quote, s[`quote-${sec.layout.textSize ?? 'L'}`], left && s.quoteLeft)}>
            <blockquote>
              <p>
                &ldquo;<Editable sid={sec.id} path="text" value={text} mode="multi" placeholder="Quote" />&rdquo;
              </p>
            </blockquote>
            {(cite || editing) && (
              <figcaption>
                <Editable sid={sec.id} path="cite" value={cite} placeholder="Who said it (optional)" />
              </figcaption>
            )}
          </figure>
        )}
        <Buttons sec={sec} keys={['primary', 'secondary']} className={cx(s.quoteButtons, !text && s.quoteButtonsOnly, left && s.buttonsLeft)} />
      </ScrollReveal>
    </Frame>
  );
}

function Faq({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} />}
      <div className={s.faq}>
        {list(sec, 'items').map((it, i) => (
          <details key={i} className={s.faqItem} open={editing || undefined} data-item={`items.${i}`}>
            <summary>
              <Editable sid={sec.id} path={`items.${i}.q`} value={String(it.q ?? '')} placeholder="Question" />
            </summary>
            <Editable sid={sec.id} path={`items.${i}.a`} value={String(it.a ?? '')} mode="rich" as="div" className={s.faqAnswer} pClassName={s.bodySmall} placeholder="Answer" />
          </details>
        ))}
      </div>
    </Frame>
  );
}

function Cta({ sec, level, editing }: Props) {
  const text = str(sec, 'text');
  return (
    <Frame sec={sec}>
      <div className={s.cta}>
        <Heading level={level} sec={sec} className={s.sectionTitle} />
        {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.ctaText} placeholder="Text (optional)" />}
        <Buttons sec={sec} keys={['primary', 'secondary']} className={sec.layout.align === 'left' ? s.buttonsLeft : s.buttonsCenter} />
      </div>
    </Frame>
  );
}

function Contact({ sec, level, editing, ctx }: Props) {
  const title = str(sec, 'title');
  const text = str(sec, 'text');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={s.sectionTitle} />}
      {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.ctaText} placeholder="Text (optional)" />}
      <div className={s.contactForm}>
        <ContactEmbed values={ctx.contactValues} />
      </div>
    </Frame>
  );
}

function ButtonRow({ sec, editing }: Props) {
  const place = str(sec, 'place') || 'center';
  const items = list(sec, 'items');
  const shown = items.map((it, i) => ({ it, i, l: (it.link as LinkValue | undefined) ?? { label: '', href: '' } })).filter(({ l }) => (l.label && l.href) || editing);
  if (!shown.length) return editing ? <Empty sec={sec} editing>Give the button words and a link in the panel on the right.</Empty> : null;
  return (
    <Frame sec={sec}>
      <div className={cx(s.buttons, s[`place-${place}`])}>
        {shown.map(({ it, i, l }) => (
          <Link key={i} href={l.href || '#'} className={it.style === 'outline' ? 'btn-outline' : 'btn'} data-item={`items.${i}`}>
            <Editable sid={sec.id} path={`items.${i}.link.label`} value={l.label} placeholder="Button words" />
          </Link>
        ))}
      </div>
    </Frame>
  );
}

function OnePhoto({ sec, editing }: Props) {
  const image = str(sec, 'image');
  const caption = str(sec, 'caption');
  const { ratio = 'landscape', width = 'wide' } = sec.layout;
  if (!image && !editing) return null;
  return (
    <Frame sec={sec}>
      <figure className={s.onePhoto}>
        {image ? (
          <Photo src={image} alt={str(sec, 'imageAlt')} ratio={RATIO_CSS[ratio]} sizes={width === 'narrow' ? '(max-width: 860px) 100vw, 720px' : '100vw'} focus={focusOf(sec.content)} />
        ) : (
          <div className={s.photoBlank} style={{ aspectRatio: RATIO_CSS[ratio] }}>
            <p className={s.empty}>Add a photo in the panel on the right.</p>
          </div>
        )}
        {(caption || editing) && (
          <figcaption>
            <Editable sid={sec.id} path="caption" value={caption} mode="multi" placeholder="Caption (optional)" />
          </figcaption>
        )}
      </figure>
    </Frame>
  );
}

function MapSection({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  const address = str(sec, 'address');
  const pin = parsePin(sec.content.pin);
  if (!pin && !address && !editing) return null;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.videoHead)} />}
      {pin ? (
        <MapView sid={sec.id} pin={pin} title={title || 'Map'} ratio={RATIO_CSS[sec.layout.ratio ?? 'cinema']} editing={editing} />
      ) : (
        editing && <p className={s.empty}>Find the place in the panel on the right.</p>
      )}
      {(address || editing) && <Editable sid={sec.id} path="address" value={address} as="p" mode="multi" className={s.mapAddress} placeholder="Address (optional)" />}
    </Frame>
  );
}

function Divider({ sec }: Props) {
  if (sec.content.style === 'ornament') {
    return (
      <Frame sec={sec}>
        <div className={s.ornament} role="separator">
          <span aria-hidden="true" />
        </div>
      </Frame>
    );
  }
  return (
    <Frame sec={sec}>
      <hr className={s.rule} />
    </Frame>
  );
}

function Spacer({ sec }: Props) {
  return <Frame sec={sec}>{sec.content.line ? <hr className={s.rule} /> : <div aria-hidden="true" />}</Frame>;
}

// ── Shop sections ────────────────────────────────────────────────────────────────────────────

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const countWord = (n: number) => WORDS[n] ?? String(n);

function MenuHero({ sec, shop, level }: Props) {
  const view = shop.view;
  if (!view) {
    return (
      <Frame sec={sec}>
        <div className={s.between}>
          <Heading level={level} sec={sec} path="betweenTitle" className={s.heroTitle} />
          <Editable sid={sec.id} path="betweenText" value={str(sec, 'betweenText')} as="p" mode="multi" className={s.heroSub} />
          <div className={s.buttons}>
            <Link href="/menus" className="btn">Past menus</Link>
            <Link href="/custom" className="btn-outline">Ask about a bespoke piece</Link>
          </div>
        </div>
      </Frame>
    );
  }
  const { menu, pieces, courses } = view;
  const signature = courses[courses.length - 1]?.pieces[0] ?? pieces[0];
  const { imageSide = 'right', height = 'L' } = sec.layout;
  const H = level === 1 ? 'h1' : 'h2';
  return (
    <Frame sec={sec}>
      <div className={cx(s.heroGrid, s[`h-${height}`], imageSide === 'left' && s.flip)}>
        <div className={s.heroCopy}>
          <p className={s.eyebrow}>{menu.served}</p>
          <H className={s.heroTitle}>{menu.title}</H>
          <p className={s.heroSub}>
            {countWord(pieces.length)} {pieces.length === 1 ? 'piece' : 'pieces'} this season, made in small numbers and finished by hand.
          </p>
          <a href="#menu" className={`btn ${s.heroCta}`}>
            <Editable sid={sec.id} path="button" value={str(sec, 'button') || 'See the menu'} />
          </a>
        </div>
        <Link href={`/piece/${signature.slug}`} className={s.heroImage} aria-label={`${signature.name}, ${menuPrice(signature.price)}`}>
          <Photo src={signature.images[0]} alt="" priority={level === 1} sizes="(max-width: 860px) 100vw, 58vw" zoom />
          <span className={s.heroCaption}>
            <span>{signature.name}</span>
            <span>{menuPrice(signature.price)}</span>
          </span>
        </Link>
      </div>
    </Frame>
  );
}

function MenuCardSection(props: Props) {
  const { sec, shop, editing } = props;
  if (!shop.view) return <Empty sec={sec} editing={editing}>The menu card shows here once a menu is current.</Empty>;
  return (
    <Frame sec={sec} id="menu">
      <ScrollReveal>
        <MenuCard view={shop.view} ratings={shop.ratings} brand={shop.brand} sample={shop.sample} />
      </ScrollReveal>
    </Frame>
  );
}

/**
 * Gallery cells, one per piece: the signature piece large, the next two wide, the rest in rows of
 * four. A short last row stretches so the grid never ends with an empty gap.
 */
export function galleryCells(signature: Piece, pieces: Piece[]): { piece: Piece; span: number; feature?: boolean }[] {
  const rest = pieces.filter((p) => p.id !== signature.id);
  if (rest.length === 0) return [{ piece: signature, span: 12 }];
  if (rest.length === 1) return [{ piece: signature, span: 7 }, { piece: rest[0], span: 5 }];
  const cells: { piece: Piece; span: number; feature?: boolean }[] = [
    { piece: signature, span: 7, feature: true },
    { piece: rest[0], span: 5 },
    { piece: rest[1], span: 5 },
  ];
  const small = rest.slice(2);
  const fullRows = Math.floor(small.length / 4) * 4;
  small.forEach((piece, i) => {
    const left = small.length - fullRows;
    cells.push({ piece, span: i < fullRows ? 3 : 12 / left });
  });
  return cells;
}

function PieceGallery({ sec, shop, level, editing }: Props) {
  if (!shop.view) return <Empty sec={sec} editing={editing}>The pieces gallery shows here once a menu is current.</Empty>;
  const { courses, pieces } = shop.view;
  const signature = courses[courses.length - 1]?.pieces[0] ?? pieces[0];
  const titleId = `${sec.id}-title`;
  return (
    <Frame sec={sec}>
      <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.galleryTitle)} id={titleId} />
      <ul className={s.pieceGrid} aria-labelledby={titleId}>
        {galleryCells(signature, pieces).map(({ piece, span, feature }, i) => {
          const limited = stockShort(piece);
          const cell = feature ? s.cellFeature : span >= 5 ? s.cellWide : s.cellSmall;
          return (
            <li key={piece.slug} className={cell} style={feature ? undefined : { gridColumn: `span ${span}` }}>
              <ScrollReveal delay={(i % 4) * 70}>
                <Link href={`/piece/${piece.slug}`} className={s.tile}>
                  <div className={s.tileImage}>
                    <Photo src={piece.images[0]} alt={piece.name} sizes={feature ? '(max-width: 860px) 100vw, 58vw' : '(max-width: 860px) 50vw, 25vw'} zoom />
                  </div>
                  <div className={s.tileText}>
                    <span className={s.tileName}>{piece.name}</span>
                    <span className={s.tilePrice}>{menuPrice(piece.price)}</span>
                  </div>
                  {limited && <span className={s.tileStock}>{limited}</span>}
                </Link>
              </ScrollReveal>
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

function GuestBook({ sec, shop, level, editing }: Props) {
  const quotes = shop.quotes.slice(0, Number(str(sec, 'count') || 3));
  if (!quotes.length && shop.shop.count === 0) {
    return <Empty sec={sec} editing={editing}>The guest book shows here once buyers leave reviews.</Empty>;
  }
  const titleId = `${sec.id}-title`;
  return (
    <Frame sec={sec}>
      <div className={s.guestHead}>
        <Heading level={level} sec={sec} className={s.sectionTitle} id={titleId} />
        <p className={s.guestStats}>
          {shop.shop.count > 0 && <Stars value={shop.shop.average} count={shop.shop.count} size={15} />}
          {shop.orders >= shop.soldMin && <span>{shop.orders} orders so far</span>}
        </p>
      </div>
      {quotes.length > 0 && (
        <ul className={s.quotes} data-cols={sec.layout.columns ?? '3'}>
          {quotes.map((q) => (
            <li key={q.id}>
              <figure className={s.guestQuote}>
                <Stars value={q.rating} />
                <blockquote>
                  <p>&ldquo;{q.comment}&rdquo;</p>
                </blockquote>
                <figcaption>{q.name}, verified buyer</figcaption>
              </figure>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}

function PastMenus({ sec, shop, level, editing }: Props) {
  if (!shop.past.length) return <Empty sec={sec} editing={editing}>Past menus show here once a menu is marked past.</Empty>;
  const titleId = `${sec.id}-title`;
  const linkLabel = str(sec, 'linkLabel');
  return (
    <Frame sec={sec}>
      <div className={s.pastHead}>
        <Heading level={level} sec={sec} className={s.sectionTitle} id={titleId} />
        {linkLabel && (
          <Link href="/menus" className={s.textLink}>
            <Editable sid={sec.id} path="linkLabel" value={linkLabel} /> <ArrowRight size={16} weight="light" aria-hidden="true" />
          </Link>
        )}
      </div>
      <ul className={s.pastRow} aria-labelledby={titleId}>
        {shop.past.map((m) => (
          <li key={m.slug}>
            <Link href={`/menus/${m.slug}`} className={s.pastCard} style={{ ['--season' as string]: m.accent }}>
              <div className={s.pastImage}>
                <Photo src={m.cover} alt="" sizes="(max-width: 860px) 100vw, 33vw" zoom />
              </div>
              <span className={s.pastTitle}>{m.title}</span>
              <span className={s.pastMeta}>
                {m.served}. {m.pieceCount} {m.pieceCount === 1 ? 'piece' : 'pieces'}.
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

export const RENDERERS: Record<string, (p: Props) => React.ReactNode> = {
  hero: Hero,
  text: Text,
  imageText: ImageText,
  features: Features,
  gallery: Gallery,
  buttons: ButtonRow,
  photo: OnePhoto,
  divider: Divider,
  map: MapSection,
  video: Video,
  quote: Quote,
  faq: Faq,
  cta: Cta,
  contact: Contact,
  spacer: Spacer,
  menuHero: MenuHero,
  menuCard: MenuCardSection,
  pieceGallery: PieceGallery,
  guestBook: GuestBook,
  pastMenus: PastMenus,
  core: (p: PartProps) => Core(p),
  pieceMain: (p: PartProps) => PieceMain(p),
  pieceReviews: (p: PartProps) => PieceReviews(p),
  pieceMore: (p: PartProps) => PieceMore(p),
  pastMenuCard: (p: PartProps) => PastMenuCard(p),
  menusIndex: (p: PartProps) => MenusIndex(p),
  bespokeIntro: (p: PartProps) => BespokeIntro(p),
};

/** Which visible section carries the page's main heading (h1), if any. */
export function mainHeadingId(doc: PageDoc): string | null {
  // A page's own part always has the main heading (the piece name, the policy title), wherever it sits.
  const own = doc.sections.find((sec) => !sec.hidden && OWNS_H1.has(sec.type));
  if (own) return own.id;
  for (const sec of doc.sections) {
    if (sec.hidden) continue;
    const f = HEADING_FIELD[sec.type];
    if (f && str(sec, f)) return sec.id;
  }
  return null;
}

/**
 * A whole page. `wrap` lets the editor's preview put a selectable frame around each section.
 * `title` is used for a hidden main heading when no section provides one.
 */
export default function PageView({
  doc,
  shop,
  title,
  editing = false,
  wrap,
  ctx = {},
}: {
  doc: PageDoc;
  shop: ShopData;
  title: string;
  editing?: boolean;
  ctx?: PageCtx;
  wrap?: (sec: Section, node: React.ReactNode) => React.ReactNode;
}) {
  const h1 = mainHeadingId(doc);
  const accent = ctx.piece?.menu.accent ?? ctx.pastMenu?.view.menu.accent ?? shop.view?.menu.accent;
  return (
    <div style={accent ? { ['--season' as string]: accent } : undefined}>
      {!h1 && <h1 className="sr-only">{title}</h1>}
      {doc.sections
        .filter((sec) => !sec.hidden)
        .map((sec) => {
          const R = RENDERERS[sec.type];
          if (!R) return null;
          const node = <R sec={sec} shop={shop} level={sec.id === h1 ? 1 : 2} editing={editing} ctx={ctx} />;
          return wrap ? wrap(sec, node) : <Fragment key={sec.id}>{node}</Fragment>;
        })}
    </div>
  );
}
