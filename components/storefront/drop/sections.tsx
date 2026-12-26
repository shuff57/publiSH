// A drop shop's own look for the page builder's sections (lib/storefront.ts). The words, photos and order are the
// owner's, edited the usual way; only the drawing differs. render.tsx calls these instead of its own.
import Image from 'next/image';
import type { ReactNode } from 'react';
import Link from '@/components/SiteLink';
import Editable from '@/components/builder/Editable';
import Photo from '@/components/Photo';
import ScrollReveal from '@/components/ScrollReveal';
import HeroVideo from '@/components/site-sections/HeroVideo';
import type { PageCtx } from '@/components/site-sections/context';
import KeepInside from '@/components/site-sections/KeepInside';
import platform from '@/components/site-sections/sections.module.css';
import { pickedSize } from '@/lib/builder/layout';
import { blockProps, frameProps, movedSideways, type BlockProps } from '@/lib/builder/adjust';
import { focusKey, focusPosition, type LinkValue, type ListItem, type Section } from '@/lib/builder/types';
import type { ShopData } from '@/lib/site-pages';
import ProductCard from './ProductCard';
import about from './about.module.css';
import home from './home.module.css';
import legal from '@/components/LegalPage.module.css';
import styles from './sections.module.css';

export interface DropProps {
  sec: Section;
  shop: ShopData;
  level: 1 | 2;
  editing: boolean;
  titleId?: string;
  /** The first products of the page: where "Shop" in the menu leads (render.tsx). */
  shopHere?: boolean;
}

const str = (sec: Section, key: string) => (typeof sec.content[key] === 'string' ? (sec.content[key] as string) : '');
/** The owner's focus point for the section's photo, as CSS object-position. */
const focusOf = (sec: Section) => focusPosition(sec.content[focusKey('image')]);

/**
 * A section, with the owner's moved and resized blocks (lib/builder/adjust.ts). Its content sits in a .site-container or,
 * where the look has none, in an element marked data-column: the blocks' offsets are measured against it.
 */
function Frame({ sec, className, id, children }: { sec: Section; className?: string; id?: string; children: ReactNode }) {
  const adjusted = frameProps(sec);
  const size = pickedSize(sec);
  return (
    <section id={id ?? sec.anchor} className={[platform.adjustable, className, size && platform[`drop-ts-${size}`]].filter(Boolean).join(' ')} data-section={sec.type} data-sid={sec.id} data-adjusted={adjusted['data-adjusted']} style={adjusted.style}>
      {/* One child unless needed, as the platform's own frame (render.tsx). */}
      {movedSideways(sec) ? <>{children}<KeepInside /></> : children}
    </section>
  );
}

function Heading({ sec, level, editing, className, id }: DropProps & { className?: string; id?: string }) {
  if (!str(sec, 'title') && !editing) return null;
  return <Editable sid={sec.id} path="title" value={str(sec, 'title')} as={level === 1 ? 'h1' : 'h2'} className={className} id={id} placeholder="Heading" block={blockProps(sec, 'title', editing)} />;
}

function Words({ sec, editing, path, as = 'p', className }: { sec: Section; editing: boolean; path: string; as?: 'p' | 'div'; className?: string }) {
  const value = str(sec, path);
  if (!value && !editing) return null;
  return <Editable sid={sec.id} path={path} value={value} as={as} mode="multi" className={className} placeholder="Text" block={blockProps(sec, path, editing)} />;
}

function Buttons({ sec, editing, className }: { sec: Section; editing: boolean; className?: string }) {
  const shown = (['primary', 'secondary'] as const)
    .map((key) => ({ key, link: sec.content[key] as LinkValue | undefined }))
    .filter((b) => b.link?.label && b.link.href);
  if (!shown.length) return null;
  return (
    <div className={className}>
      {shown.map(({ key, link }, i) => (
        <Link key={key} href={link!.href} className={i ? 'btn-outline' : 'btn'} {...blockProps(sec, key, editing)}>
          <Editable sid={sec.id} path={`${key}.label`} value={link!.label} />
        </Link>
      ))}
    </div>
  );
}

/** A link in words, for a card: this shop's own are "Click to view →". */
function TextLink({ sec, path, link, block }: { sec: Section; path: string; link: LinkValue | undefined; block?: BlockProps }) {
  if (!link?.label || !link.href) return null;
  return (
    <Link href={link.href} className={styles.textLink} {...block}>
      <Editable sid={sec.id} path={`${path}.label`} value={link.label} /> <span aria-hidden="true">→</span>
    </Link>
  );
}

/** With a photo: the whole photo at its own shape, words over its foot. Without one: a plain page heading. */
export function DropHero(props: DropProps) {
  const { sec, level, editing } = props;
  const image = str(sec, 'image');
  if (!image) {
    return (
      <Frame sec={sec} className={about.hero}>
        <div data-column>
          <Words sec={sec} editing={editing} path="eyebrow" className={about.eyebrow} />
          <Heading {...props} className={about.heroHeading} />
          <Words sec={sec} editing={editing} path="text" className={about.heroSub} />
          <Buttons sec={sec} editing={editing} className={home.viewAllWrap} />
        </div>
      </Frame>
    );
  }
  const focus = focusOf(sec);
  return (
    <Frame sec={sec}>
      {/* The words move over the photo and never off it (Arrange.tsx); the photo behind them stays put, as on the platform. */}
      <div className="jt-hero" data-column data-photo-stage>
        <Image src={image} alt={str(sec, 'imageAlt')} width={1400} height={1400} priority={level === 1} sizes="100vw" className={home.heroImg} style={focus ? { objectPosition: focus } : undefined} />
        <HeroVideo src={str(sec, 'video')} poster={image} focus={focus} />
        <div className={`jt-hero-overlay ${styles.heroWords}`}>
          <Words sec={sec} editing={editing} path="eyebrow" className="jt-hero-sub" />
          <Heading {...props} className="jt-hero-title" />
          <Words sec={sec} editing={editing} path="text" className={home.heroSubText} />
          <Buttons sec={sec} editing={editing} className={home.heroBtnRow} />
        </div>
      </div>
    </Frame>
  );
}

export function DropProducts(props: DropProps) {
  const { sec, shop, editing } = props;
  const view = shop.view;
  return (
    <Frame sec={sec} id="products" className="site-container">
      {props.shopHere && <span id="menu" />}
      <div className="jt-section-head">
        <Heading {...props} />
        <Words sec={sec} editing={editing} path="intro" />
      </div>
      {view ? (
        <div className="jt-product-grid">
          {view.pieces.map((p) => (
            <ProductCard key={p.slug} piece={p} menu={view.menu} sample={shop.sample} />
          ))}
        </div>
      ) : (
        <div className={home.emptyWrap}>
          <p className={home.emptyText}>New collection coming soon</p>
        </div>
      )}
    </Frame>
  );
}

/** The strip of short claims under the shop: a label and a small line each, under a heading when it has one. */
export function DropStrip(props: DropProps) {
  const { sec, editing, titleId } = props;
  const items = Array.isArray(sec.content.items) ? (sec.content.items as ListItem[]) : [];
  // "These are steps, in order": an ordered list, as on the platform.
  const List = sec.content.numbered ? 'ol' : 'ul';
  return (
    <Frame sec={sec} className={home.brandStrip}>
      <div className="site-container">
        <Heading {...props} className={`${home.sectionHeading} ${styles.stripHeading}`} id={titleId} />
        <List className={`${home.brandGrid} ${styles.stripList}`} aria-labelledby={str(sec, 'title') ? titleId : undefined}>
          {items.map((it, i) => (
            <li key={i} data-item={`items.${i}`} {...blockProps(sec, `items.${i}`, editing)}>
              <Editable sid={sec.id} path={`items.${i}.title`} value={String(it.title ?? '')} as="p" className={home.brandLabel} placeholder="Title" />
              <Editable sid={sec.id} path={`items.${i}.text`} value={String(it.text ?? '')} as="p" className={home.brandSub} placeholder="Text" />
              <TextLink sec={sec} path={`items.${i}.link`} link={it.link as LinkValue | undefined} />
            </li>
          ))}
        </List>
      </div>
    </Frame>
  );
}

/** A centred row of buttons under the shop: the same width each, close to the grid. */
export function DropButtons({ sec, editing }: DropProps) {
  const items = Array.isArray(sec.content.items) ? (sec.content.items as { link?: LinkValue; style?: string }[]) : [];
  // An unfinished button shows only while editing, to be finished there.
  const shown = items.map((it, i) => ({ i, style: it.style, link: it.link ?? { label: '', href: '' } })).filter(({ link }) => (link.label && link.href) || editing);
  if (!shown.length && !editing) return null;
  return (
    <Frame sec={sec}>
      <div className="site-container">
        {shown.length ? (
          <div className={home.viewAllWrap}>
            {shown.map(({ i, style, link }) => (
              <Link key={i} href={link.href || '#'} className={style === 'outline' ? 'btn-outline' : 'btn'} data-item={`items.${i}`} {...blockProps(sec, `items.${i}`, editing)}>
                <Editable sid={sec.id} path={`items.${i}.link.label`} value={link.label} placeholder="Button words" />
              </Link>
            ))}
          </div>
        ) : (
          <p className={platform.empty}>Give the button words and a link in the panel on the right.</p>
        )}
      </div>
    </Frame>
  );
}

/** Half photo, half words, numbered down the page. */
export function DropSplit(props: DropProps) {
  const { sec, editing } = props;
  const image = str(sec, 'image');
  const side = sec.layout.imageSide === 'right' ? 'right' : 'left';
  const link = sec.content.link as LinkValue | undefined;
  // The half itself is what moves and resizes: the photo inside always fills it.
  const photo = blockProps(sec, 'image', editing, 'photo');
  return (
    <Frame sec={sec} className={`${about.section} ${styles.numbered}`}>
      <div className={about.row} data-column>
        {image ? (
          <div className={about.imgCell} data-position={side} {...photo}>
            <ScrollReveal from={side} className={about.scrollReveal}>
              <Photo src={image} alt={str(sec, 'imageAlt')} sizes="(max-width: 768px) 100vw, 50vw" focus={focusOf(sec)} />
            </ScrollReveal>
          </div>
        ) : (
          <div className={about.imgEmpty} data-position={side} {...photo} />
        )}
        <div className={about.textCell} data-image-position={side}>
          <ScrollReveal from={side === 'left' ? 'right' : 'left'} delay={120}>
            <p className={`${about.indexLabel} ${styles.number}`} aria-hidden="true" />
            <Heading {...props} className={about.sectionHeading} id={props.titleId} />
            <div className={about.divider} />
            <Words sec={sec} editing={editing} path="lede" className={about.bodyPara} />
            <Editable sid={sec.id} path="body" value={str(sec, 'body')} mode="rich" as="div" pClassName={about.bodyPara} placeholder="Text" block={blockProps(sec, 'body', editing)} />
            {/* This shop's photo-and-words sections end in a button. */}
            {link?.label && link.href && (
              <p className={styles.splitLink}>
                <Link href={link.href} className="btn" {...blockProps(sec, 'link', editing)}>
                  <Editable sid={sec.id} path="link.label" value={link.label} />
                </Link>
              </p>
            )}
          </ScrollReveal>
        </div>
      </div>
    </Frame>
  );
}

export function DropCta(props: DropProps) {
  const { sec, editing } = props;
  return (
    <Frame sec={sec} className={about.cta}>
      <div data-column>
        <ScrollReveal from="bottom">
          <Heading {...props} className={about.ctaHeading} />
          <Words sec={sec} editing={editing} path="text" className={about.ctaSub} />
          <Buttons sec={sec} editing={editing} className={styles.ctaButtons} />
        </ScrollReveal>
      </div>
    </Frame>
  );
}

/** "Last updated November 3, 2026" on a line of its own, opening the words: the policies' small print. */
const DATED = /^\s*last updated\b[^\n]{0,60}(\n\s*\n|\s*$)/i;
/** The platform's own space above and below a section of words (render.tsx PAD). */
const LEGAL_PAD: Record<string, string> = { none: '0px', S: '48px', M: '96px', L: '120px' };
const LEGAL_SIZE: Record<string, string> = { S: styles.legalS, L: styles.legalL, XL: styles.legalXL };

/** Words on the Copyright & Artwork page, in the policies' type (LegalPage.tsx) and the owner's layout. */
export function DropLegal(props: DropProps) {
  const { sec, level, editing } = props;
  const { width = 'narrow', align, tone = 'plain', spacing = 'M', textSize = 'M' } = sec.layout;
  const body = str(sec, 'body');
  const link = sec.content.link as LinkValue | undefined;
  const pad = LEGAL_PAD[spacing] ?? LEGAL_PAD.M;
  const adjusted = frameProps(sec);
  const words = (
    <div className={['site-container', width === 'full' && platform['w-full']].filter(Boolean).join(' ')}>
      <div className={[width === 'narrow' && legal.inner, align === 'center' && styles.legalCenter, LEGAL_SIZE[textSize]].filter(Boolean).join(' ')}>
        <Heading {...props} className={level === 1 ? `page-title ${legal.title}` : styles.legalHeading} />
        <Editable sid={sec.id} path="body" value={body} mode="rich" as="div" className={DATED.test(body) ? `${legal.body} ${styles.dated}` : legal.body} placeholder="Write here" block={blockProps(sec, 'body', editing)} />
        {link?.label && link.href && (
          <div className={legal.body}>
            <p>
              <Link href={link.href} {...blockProps(sec, 'link', editing)}>
                <Editable sid={sec.id} path="link.label" value={link.label} />
              </Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
  return (
    // The platform's own frame: its space and background are the owner's layout choices.
    <section
      id={sec.anchor}
      className={[platform.section, platform[`tone-${tone}`], align === 'center' && platform.center].filter(Boolean).join(' ')}
      data-section={sec.type}
      data-sid={sec.id}
      data-adjusted={adjusted['data-adjusted']}
      style={{ ['--pt' as string]: pad, ['--pb' as string]: pad, ...adjusted.style }}
    >
      {movedSideways(sec) ? <>{words}<KeepInside /></> : words}
    </section>
  );
}

/**
 * The space the policies keep above and below, on the page itself: the editor's preview wraps every section, so a
 * section can't tell there whether it is the first or the last.
 */
export function legalPage(sections: Section[]): string | undefined {
  const shown = sections.filter((sec) => !sec.hidden);
  return [shown[0]?.type === 'text' && styles.legalTop, shown.at(-1)?.type === 'text' && styles.legalFoot].filter(Boolean).join(' ') || undefined;
}

/** The drop shop's drawing of a section, or null where the platform's own is used. */
export function dropRenderer(sec: Section, ctx: PageCtx = {}): ((p: DropProps) => ReactNode) | null {
  if (sec.type === 'hero') return !str(sec, 'image') || sec.layout.photo === 'behind' ? DropHero : null;
  if (sec.type === 'products') return DropProducts;
  if (sec.type === 'imageText') return DropSplit;
  if (sec.type === 'cta') return DropCta;
  if (sec.type === 'text' && ctx.copyright) return DropLegal;
  if (sec.type === 'buttons' && sec.content.place === 'center') return DropButtons;
  // Only the soft, photo-less row of claims; other column sections keep their usual shape.
  const items = Array.isArray(sec.content.items) ? (sec.content.items as ListItem[]) : [];
  if (sec.type === 'features' && sec.layout.tone === 'soft' && !items.some((i) => i.image)) return DropStrip;
  return null;
}
