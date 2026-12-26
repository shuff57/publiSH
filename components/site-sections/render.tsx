// How each 4U3D section looks. Used by the real pages (server-rendered) and by the editor's preview
// (client), so nothing here may load data: shop data comes in as props (lib/site-pages.ts).
import { Fragment } from 'react';
import Link from '@/components/SiteLink';
import { ArrowRight } from '@phosphor-icons/react/dist/ssr';
import { hoursWords, telHref } from '@/lib/visit';
import ContactEmbed from '@/components/ContactEmbed';
import MenuCard from '@/components/menu/MenuCard';
import Photo from '@/components/Photo';
import ScrollReveal from '@/components/ScrollReveal';
import Stars from '@/components/Stars';
import AddItem from '@/components/builder/AddItem';
import Editable from '@/components/builder/Editable';
import { RATIO_CSS, pickedSize } from '@/lib/builder/layout';
import { focusKey, focusPosition, type LinkValue, type ListItem, type PageDoc, type Section } from '@/lib/builder/types';
import { stockShort } from '@/lib/catalog-format';
import type { Piece } from '@/lib/catalog-types';
import { menuPrice } from '@/lib/format';
import Price from '@/components/Price';
import { wasPriceFor } from '@/lib/was-price';
import { embedUrl, parseVideo } from '@/lib/video';
import { parsePin } from '@/lib/map';
import FilterChips from './FilterChips';
import { parseInline, safeHref } from '@/lib/builder/rich-text';
import { inlineNodes } from '@/components/builder/RichBody';
import { codeWords, feedKey, fill, fillHref, get, markParts, matches, nameOk, own, soleField, type FeedItem } from '@/lib/feed';
import { NEW_AREA, parseArea, type Area } from '@/lib/builder/area';
import { shopSection } from '@/lib/shop-section';
import { blockProps, frameProps, movedSideways, type BlockProps } from '@/lib/builder/adjust';
import KeepInside from './KeepInside';
import HeroVideo from './HeroVideo';
import { CINEMATIC_ART, cinematicArtFor } from './cinematic-scenes';
import SceneAtmosphere from './SceneAtmosphere';
import { studyVisualFor } from './study-motion';
import SceneEdit from './SceneEdit';
import MovableBoard from './MovableBoard';
import FreeCanvas from './FreeCanvas';
import { sectionBoard } from './board-compositions';
import type { ShopData } from '@/lib/site-pages';
import { HEADING_FIELD, OWNS_H1, SECTION_DEFS } from './defs';
import { sectionHeadingIds } from '@/lib/builder/ops';
import type { PageCtx } from './context';
import { BespokeIntro, Core, MenusIndex, PastMenuCard, PieceMain, PieceMore, PieceReviews, type PartProps } from './render-pages';
import VideoPlayer from './VideoPlayer';
import NewsletterForm from './NewsletterForm';
import { dropRenderer, legalPage } from '@/components/storefront/drop/sections';
import ShareButtons from '@/components/ShareButtons';
import MapView from './MapViewLazy';
import s from './sections.module.css';
import { snippetSlots } from '@/lib/snippet-id';
import { MAX_SNIPPET_USES } from '@/lib/builder/validate';

interface Props {
  sec: Section;
  titleId?: string;
  shop: ShopData;
  /** 1 for the page's main heading, 2 otherwise. */
  level: 1 | 2;
  /** In the editor's preview: show empty states and placeholders. */
  editing: boolean;
  /** The page's own data: the piece, the past menu, the fixed part (see context.ts). */
  ctx: PageCtx;
  /** Where on the page a snippet may show (lib/snippet-id.ts snippetSlots): "<section id>" or "<section id>:<item>". */
  slots: ReadonlyMap<string, string>;
  /** This section is where "/#menu" lands (lib/shop-section.ts), and has no such id of its own. */
  shopHere?: boolean;
}

const str = (sec: Section, key: string) => (typeof sec.content[key] === 'string' ? (sec.content[key] as string) : '');
const lnk = (sec: Section, key: string) => (sec.content[key] as LinkValue | undefined) ?? { label: '', href: '' };
const list = (sec: Section, key: string) => (Array.isArray(sec.content[key]) ? (sec.content[key] as ListItem[]) : []);
/** A photo field's focus point as CSS object-position (lib/builder/types.ts focusKey). */
const focusOf = (o: Record<string, unknown>, key = 'image') => focusPosition(o[focusKey(key)]);
const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
/** A movable block's attributes (lib/builder/adjust.ts): none on a public page until it is moved or resized. */
const at = blockProps;
const withStyle = (block: BlockProps, style: React.CSSProperties) => ({ ...block, style: { ...style, ...block.style } });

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
  products: { L: [100, 120] },
  imageText: { M: [48, 116] },
  pastMenus: { L: [112, 120] },
};

function Frame({ sec, children, id, label, contained = true, shopHere = false }: { sec: Section; children: React.ReactNode; id?: string; label?: string; contained?: boolean; shopHere?: boolean }) {
  const { spacing = 'M', tone = 'plain', width = 'wide', align } = sec.layout;
  const [pt, pb] = PAD_BY_TYPE[sec.type]?.[spacing] ?? PAD[spacing] ?? PAD.M;
  const adjusted = frameProps(sec);
  const size = pickedSize(sec);
  const inside = contained ? <div className={cx('site-container', s[`w-${width}`])}>{children}</div> : children;
  const body = shopHere ? <><span id="menu" />{inside}</> : inside;
  return (
    <section
      // A section with an id of its own (#menu, #newsletter) keeps it; any other can have a link name (Section.anchor).
      id={id ?? sec.anchor}
      aria-label={label}
      className={cx(s.section, s[`tone-${tone}`], align === 'center' && s.center, size && s[`ts-${size}`])}
      // Stable hooks for a site's custom CSS (lib/custom-css.ts): the section's kind and its own id.
      data-section={sec.type}
      data-sid={sec.id}
      data-adjusted={adjusted['data-adjusted']}
      style={{ ['--pt' as string]: `${pt}px`, ['--pb' as string]: `${pb}px`, ...adjusted.style }}
    >
      {/* One child unless needed: a second slot would change the ids React makes inside. */}
      {movedSideways(sec) ? <>{body}<KeepInside /></> : body}
    </section>
  );
}

function Heading({ level, sec, path = 'title', className, id, block }: { level: 1 | 2; sec: Section; path?: string; className?: string; id?: string; block?: BlockProps }) {
  return <Editable sid={sec.id} path={path} value={str(sec, path)} as={level === 1 ? 'h1' : 'h2'} className={className} id={id} placeholder="Heading" block={block} />;
}

function Buttons({ sec, keys, className, editing }: { sec: Section; keys: [string, string]; className?: string; editing: boolean }) {
  const [a, b] = keys.map((k) => lnk(sec, k));
  const shown = [a, b].filter((l) => l.label && l.href);
  if (!shown.length) return null;
  return (
    <div className={cx(s.buttons, className)}>
      {a.label && a.href && (
        <Link href={a.href} className="btn" {...at(sec, keys[0], editing)}>
          <Editable sid={sec.id} path={`${keys[0]}.label`} value={a.label} />
        </Link>
      )}
      {b.label && b.href && (
        <Link href={b.href} className={a.label && a.href ? 'btn-outline' : 'btn'} {...at(sec, keys[1], editing)}>
          <Editable sid={sec.id} path={`${keys[1]}.label`} value={b.label} />
        </Link>
      )}
    </div>
  );
}

function TextLink({ sec, path, value, block }: { sec: Section; path: string; value: LinkValue; block?: BlockProps }) {
  if (!value.label || !value.href) return null;
  return (
    <Link href={value.href} className={s.textLink} {...block}>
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

export { HERO_VIDEO } from './HeroVideo';

function Hero({ sec, level, editing }: Props) {
  const { imageSide = 'right', height = 'L', photo = 'beside' } = sec.layout;
  const image = str(sec, 'image');
  const video = str(sec, 'video');
  const focus = focusOf(sec.content);
  const study = studyVisualFor(image);
  const eyebrow = str(sec, 'eyebrow');
  const text = str(sec, 'text');
  if (image && photo === 'behind') {
    // The photo fills the width with a dark wash over it; the words sit on top in light colours on
    // every palette, so they stay readable whatever the photo is.
    return (
      <Frame sec={sec} contained={false}>
        <div className={cx(s.heroBehind, s[`hb-${height}`])}>
          <Photo src={image} alt={str(sec, 'imageAlt')} priority={level === 1} sizes="100vw" focus={focus} className={s.heroBehindPhoto} />
          {video && <HeroVideo src={video} poster={image} className={s.heroBehindPhoto} focus={focus} />}
          {study && !editing && !video && <SceneAtmosphere art={study} focus={focus ?? '50% 50%'} />}
          <div className={cx('site-container', s.heroBehindCopy)}>
            {(eyebrow || editing) && <Editable sid={sec.id} path="eyebrow" value={eyebrow} as="p" className={s.eyebrow} placeholder="Small line above" block={at(sec, 'eyebrow', editing)} />}
            <Heading level={level} sec={sec} className={s.heroTitle} block={at(sec, 'title', editing)} />
            {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.heroSub} placeholder="A line or two" block={at(sec, 'text', editing)} />}
            <Buttons sec={sec} keys={['primary', 'secondary']} editing={editing} />
          </div>
        </div>
      </Frame>
    );
  }
  return (
    <Frame sec={sec}>
      <div className={cx(s.heroGrid, image ? s[`h-${height}`] : s.heroSolo, imageSide === 'left' && s.flip)}>
        <div className={s.heroCopy}>
          {(eyebrow || editing) && <Editable sid={sec.id} path="eyebrow" value={eyebrow} as="p" className={s.eyebrow} placeholder="Small line above" block={at(sec, 'eyebrow', editing)} />}
          <Heading level={level} sec={sec} className={s.heroTitle} block={at(sec, 'title', editing)} />
          {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.heroSub} placeholder="A line or two" block={at(sec, 'text', editing)} />}
          <Buttons sec={sec} keys={['primary', 'secondary']} editing={editing} />
        </div>
        {image && (
          <div className={s.heroImage} {...at(sec, 'image', editing, 'photo')}>
            <Photo src={image} alt={str(sec, 'imageAlt')} priority={level === 1} sizes="(max-width: 860px) 100vw, 58vw" focus={focus} />
            {video && <HeroVideo src={video} poster={image} focus={focus} />}
            {study && !editing && !video && <SceneAtmosphere art={study} focus={focus ?? '50% 50%'} />}
          </div>
        )}
      </div>
    </Frame>
  );
}

// ── Scene: a picture people click to get around (docs/scene-section-design.md) ─────────────────

/** The section's Picture shape as a CSS aspect ratio: the frame keeps the picture's own shape, so spots stay put. */
const SCENE_SHAPE: Record<string, string> = { '16:9': '16 / 9', '3:2': '3 / 2', '4:3': '4 / 3', '21:9': '21 / 9' };
/** The same shape as one number, for fitting the whole picture on the screen (sections.module.css .sceneStage). */
const SCENE_AR: Record<string, number> = { '16:9': 16 / 9, '3:2': 3 / 2, '4:3': 4 / 3, '21:9': 21 / 9 };

function Scene({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  const text = str(sec, 'text');
  const image = str(sec, 'image');
  const video = str(sec, 'video');
  if (!image && !editing) return null;
  const spots = list(sec, 'spots')
    .map((sp, i) => ({ n: i + 1, link: (sp.link as LinkValue | undefined) ?? { label: '', href: '' }, area: parseArea(sp.area) }))
    .filter((sp) => sp.area && sp.link.label && sp.link.href);
  const always = sec.content.labels === 'always';
  const overlay = sec.content.heading === 'overlay';
  const cinematic = overlay ? cinematicArtFor(image) : undefined;
  const workbenchPhoto = image === CINEMATIC_ART.workbench.image;
  const study = overlay ? studyVisualFor(image) : undefined;
  const art = cinematic ?? study;
  const tactics = art === 'hoops';
  const shape = SCENE_SHAPE[str(sec, 'shape')] ? str(sec, 'shape') : '16:9';
  const heading = (
    <>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.sceneHead, sec.content.heading === 'hidden' && !editing && 'sr-only')} />}
      {(text || (overlay && editing)) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.sceneLead} placeholder="A line about this scene" />}
    </>
  );
  const navigation = (
    <ol className={overlay ? s.sceneActions : s.sceneList} aria-hidden={overlay ? undefined : true}>
      {spots.map(({ n, link }, index) => (
        <li key={n}>
          <Link href={link.href} tabIndex={overlay ? undefined : -1}>
            {!overlay && <span className={s.sceneNum} aria-hidden="true">{n}</span>}
            {link.label}
            {overlay && index === 0 && <ArrowRight size={17} weight="light" aria-hidden="true" />}
          </Link>
        </li>
      ))}
    </ol>
  );
  // The picture and what lies on it: the links for visitors, or the editor's boxes.
  const stage = (layer: React.ReactNode) => (
    <div className={s.sceneStage} style={{ aspectRatio: SCENE_SHAPE[shape], ['--ar' as string]: SCENE_AR[shape] }}>
      {image ? (
        <Photo src={image} alt={str(sec, 'imageAlt')} priority={level === 1} sizes="100vw" className={workbenchPhoto ? s.sceneWorkbenchPhoto : undefined} />
      ) : (
        <p className={s.empty}>Add the picture in the panel on the right.</p>
      )}
      {image && video && <HeroVideo src={video} poster={image} />}
      {workbenchPhoto && !video && !editing && shape === '16:9' && (
        <span
          className={s.sceneWorkbenchMotion}
          style={{ backgroundImage: `url("${CINEMATIC_ART.workbench.motion}")` }}
          aria-hidden="true"
        />
      )}
      {art && !workbenchPhoto && (tactics || (!video && !editing && shape === '16:9')) && <SceneAtmosphere art={art} still={editing || !!video} />}
      {layer}
      {!editing && spots.map(({ n, link, area }) => {
        const a = area as NonNullable<typeof area>;
        const pinX = a.x + (a.w * a.px) / 100;
        return (
          <Link
            key={n}
            href={link.href}
            className={cx(s.spot, a.y < 14 && s.spotBelow, overlay && pinX > 83 && s.spotRight)}
            tabIndex={overlay ? -1 : undefined}
            aria-hidden={overlay || undefined}
            style={{ ['--x' as string]: `${a.x}%`, ['--y' as string]: `${a.y}%`, ['--w' as string]: `${a.w}%`, ['--h' as string]: `${a.h}%`, ['--px' as string]: `${a.px}%`, ['--py' as string]: `${a.py}%` }}
          >
            <span className={s.spotPin} aria-hidden="true">{n}</span>
            <span className={s.spotLabel}>{link.label}</span>
          </Link>
        );
      })}
    </div>
  );
  return (
    <Frame sec={sec} contained={!overlay}>
      {!overlay && heading}
      <div
        className={cx(s.scene, always && s.sceneAlways, overlay && s.sceneBackdrop, editing && s.sceneEditing)}
        data-scene-poster={tactics || undefined}
        data-scene-illustration={study || undefined}
        data-scene-screen={cinematic === 'calculator' || undefined}
        style={cinematic ? { ['--scene-shadow' as string]: CINEMATIC_ART[cinematic].shadow } : undefined}
      >
        {overlay && <div className={s.sceneCopy}>{heading}{!editing && navigation}</div>}
        {editing ? (
          <SceneEdit
            sid={sec.id}
            stage={stage}
            spots={list(sec, 'spots').map((sp, index) => ({
              index,
              label: ((sp.link as LinkValue | undefined)?.label ?? '').trim(),
              // A spot just added in the panel has no place yet: it starts in the middle, as it will be saved.
              area: parseArea(sp.area) ?? (parseArea(NEW_AREA) as Area),
            }))}
          />
        ) : stage(false)}
        {/* The editor has its own list of these under the picture (SceneEdit). */}
        {!overlay && !editing && navigation}
      </div>
    </Frame>
  );
}

function Text({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  return (
    <Frame sec={sec}>
      <div className={cx(s.text, s[`size-${sec.layout.textSize ?? 'M'}`])}>
        {(title || editing) && <Heading level={level} sec={sec} className={s.sectionTitle} block={at(sec, 'title', editing)} />}
        <Editable sid={sec.id} path="body" value={str(sec, 'body')} mode="rich" as="div" pClassName={s.body} placeholder="Write here" block={at(sec, 'body', editing)} />
        <TextLink sec={sec} path="link" value={lnk(sec, 'link')} block={at(sec, 'link', editing)} />
      </div>
    </Frame>
  );
}

function ImageText({ sec, level, editing, titleId }: Props) {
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
            <Photo src={image} alt={str(sec, 'imageAlt')} ratio={RATIO_CSS[ratio]} priority={big} sizes="(max-width: 860px) 100vw, 42vw" focus={focusOf(sec.content)} block={at(sec, 'image', editing, 'photo')} />
          </ScrollReveal>
        )}
        <ScrollReveal className={s.splitCopy}>
          <Heading level={level} sec={sec} className={big ? s.pageTitle : s.splitTitle} id={titleId} block={at(sec, 'title', editing)} />
          {(lede || editing) && <Editable sid={sec.id} path="lede" value={lede} as="p" mode="multi" className={s.lede} placeholder="Opening line (optional)" block={at(sec, 'lede', editing)} />}
          {(body || editing) && <Editable sid={sec.id} path="body" value={body} mode="rich" as="div" className={s.splitBody} pClassName={s.body} placeholder="Text" block={at(sec, 'body', editing)} />}
          <TextLink sec={sec} path="link" value={lnk(sec, 'link')} block={at(sec, 'link', editing)} />
        </ScrollReveal>
      </div>
    </Frame>
  );
}

function Features(props: Props) {
  if (props.sec.layout.style === 'logos') return <Logos {...props} />;
  const { sec, level, editing, titleId } = props;
  const { columns = '3', rhythm = 'even' } = sec.layout;
  const people = sec.layout.style === 'people';
  // People get round photos, so their shape is always square.
  const ratio = people ? 'square' : (sec.layout.ratio ?? 'landscape');
  const items = list(sec, 'items');
  const title = str(sec, 'title');
  const n = Number(columns);
  const List = sec.content.numbered ? 'ol' : 'ul';
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} id={titleId} block={at(sec, 'title', editing)} />}
      <List className={cx(s.features, rhythm === 'stepped' && s.stepped, people && s.people)} data-cols={columns} aria-labelledby={title ? titleId : undefined}>
        {items.map((it, i) => {
          const image = typeof it.image === 'string' ? it.image : '';
          const text = typeof it.text === 'string' ? it.text : '';
          return (
            <li key={i} data-item={`items.${i}`} {...withStyle(at(sec, `items.${i}`, editing), { ['--k' as string]: i % n })}>
              <ScrollReveal delay={(i % n) * 80}>
                {image ? (
                  <Photo src={image} alt="" ratio={RATIO_CSS[ratio]} sizes={people ? '240px' : `(max-width: 860px) 100vw, ${Math.round(100 / n)}vw`} focus={focusOf(it)} className={people ? s.personPhoto : undefined} />
                ) : (
                  people && editing && <span className={cx(s.personPhoto, s.personBlank)} aria-hidden="true" />
                )}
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

/** Columns in the Logos style: each column's photo is a logo, its title the logo's name. */
function Logos({ sec, level, editing, titleId }: Props) {
  const items = list(sec, 'items');
  const title = str(sec, 'title');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.logosTitle)} id={titleId} block={at(sec, 'title', editing)} />}
      <ul className={s.logos} data-cols={sec.layout.columns ?? '4'} aria-labelledby={title ? titleId : undefined}>
        {items.map((it, i) => {
          const image = typeof it.image === 'string' ? it.image : '';
          const name = String(it.title ?? '');
          const href = (it.link as LinkValue | undefined)?.href ?? '';
          // The name is the logo's text alternative; without a logo, the name itself shows.
          const mark = image ? (
            // eslint-disable-next-line @next/next/no-img-element -- a logo keeps its own shape, never cropped
            <img src={image} alt={name} className={s.logo} loading="lazy" />
          ) : (
            <Editable sid={sec.id} path={`items.${i}.title`} value={name} className={s.logoName} placeholder="Name" />
          );
          return (
            <li key={i} data-item={`items.${i}`} {...at(sec, `items.${i}`, editing)}>
              {href && !editing ? (
                <Link href={href} className={s.logoLink}>
                  {mark}
                </Link>
              ) : (
                mark
              )}
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

function Reviews({ sec, level, editing }: Props) {
  const items = list(sec, 'items');
  const title = str(sec, 'title');
  const titleId = `${sec.id}-title`;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} id={titleId} block={at(sec, 'title', editing)} />}
      <ul className={s.quotes} data-cols={sec.layout.columns ?? '3'} aria-labelledby={title ? titleId : undefined}>
        {items.map((it, i) => {
          const text = String(it.text ?? '');
          const name = String(it.name ?? '');
          const detail = String(it.detail ?? '');
          const stars = Number(it.stars) || 0;
          if (!text && !editing) return null;
          return (
            <li key={i} data-item={`items.${i}`} {...at(sec, `items.${i}`, editing)}>
              <ScrollReveal delay={(i % 3) * 80}>
                <figure className={s.guestQuote}>
                  {stars > 0 && <Stars value={stars} />}
                  <blockquote>
                    <p>
                      &ldquo;<Editable sid={sec.id} path={`items.${i}.text`} value={text} mode="multi" placeholder="What they said" />&rdquo;
                    </p>
                  </blockquote>
                  {(name || detail || editing) && (
                    <figcaption>
                      <Editable sid={sec.id} path={`items.${i}.name`} value={name} placeholder="Name" />
                      {(detail || editing) && (
                        <span className={s.reviewDetail}>
                          <Editable sid={sec.id} path={`items.${i}.detail`} value={detail} placeholder="Where it is from" />
                        </span>
                      )}
                    </figcaption>
                  )}
                </figure>
              </ScrollReveal>
            </li>
          );
        })}
      </ul>
      {editing && <AddItem sid={sec.id} count={items.length}>Add a review</AddItem>}
      <TextLink sec={sec} path="link" value={lnk(sec, 'link')} block={at(sec, 'link', editing)} />
    </Frame>
  );
}

function PriceList({ sec, level, editing, titleId }: Props) {
  const title = str(sec, 'title');
  const intro = str(sec, 'intro');
  const note = str(sec, 'note');
  // An item with a group heading starts a new group; items before the first heading form one without.
  const groups: { heading: string; at: number; items: { it: ListItem; i: number }[] }[] = [];
  list(sec, 'items').forEach((it, i) => {
    const heading = String(it.heading ?? '');
    if (heading || !groups.length) groups.push({ heading, at: i, items: [] });
    groups[groups.length - 1].items.push({ it, i });
  });
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.priceTitle)} id={titleId} block={at(sec, 'title', editing)} />}
      {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={s.priceIntro} placeholder="Text under the heading (optional)" block={at(sec, 'intro', editing)} />}
      <div className={s.priceGroups} data-cols={sec.layout.columns ?? '1'}>
        {groups.map((g) => (
          <div key={g.at} className={s.priceGroup}>
            {g.heading && <Editable sid={sec.id} path={`items.${g.at}.heading`} value={g.heading} as="h3" className={s.priceHeading} />}
            <ul className={s.prices}>
              {g.items.map(({ it, i }) => {
                const text = String(it.text ?? '');
                const price = String(it.price ?? '');
                return (
                  <li key={i} data-item={`items.${i}`} className={s.priceItem} {...at(sec, `items.${i}`, editing)}>
                    <p className={s.priceLine}>
                      <Editable sid={sec.id} path={`items.${i}.name`} value={String(it.name ?? '')} className={s.priceName} placeholder="Name" />
                      <span className={s.priceDots} aria-hidden="true" />
                      {(price || editing) && <Editable sid={sec.id} path={`items.${i}.price`} value={price} className={s.price} placeholder="Price" />}
                    </p>
                    {(text || editing) && <Editable sid={sec.id} path={`items.${i}.text`} value={text} as="p" mode="multi" className={s.priceText} placeholder="Short line (optional)" />}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {editing && <AddItem sid={sec.id} count={list(sec, 'items').length}>Add a price</AddItem>}
      {(note || editing) && <Editable sid={sec.id} path="note" value={note} as="p" mode="multi" className={s.priceNote} placeholder="Note under the list (optional)" block={at(sec, 'note', editing)} />}
    </Frame>
  );
}

function Newsletter({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  const text = str(sec, 'text');
  // One per page (defs.ts maxPerPage), so a link to #newsletter (the Links starter) can reach it.
  return (
    <Frame sec={sec} id="newsletter">
      <div className={s.signupBox}>
        {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.signupTitle)} />}
        {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.signupText} placeholder="What you will send, and how often" />}
        <NewsletterForm button={str(sec, 'button')} done={str(sec, 'done')} editing={editing} />
        <p className={s.signupSmall}>
          You get one email to confirm first. <Link href="/privacy">Privacy</Link>
        </p>
      </div>
    </Frame>
  );
}

function Hours({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  const note = str(sec, 'note');
  const address = str(sec, 'address');
  const phone = str(sec, 'phone');
  const hours = list(sec, 'hours');
  const pin = parsePin(sec.content.pin);
  const tel = telHref(phone);
  if (!hours.length && !address && !phone && !pin && !editing) return null;
  const flip = sec.layout.imageSide === 'left';
  return (
    <Frame sec={sec}>
      <div className={cx(s.hoursGrid, !!pin && s.hoursWithMap, flip && s.hoursFlip)}>
        <div className={s.hoursText}>
          {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.hoursTitle)} block={at(sec, 'title', editing)} />}
          {hours.length > 0 && (
            <dl className={s.hoursList}>
              {hours.map((h, i) => (
                <div key={i} data-item={`hours.${i}`} className={s.hoursRow} {...at(sec, `hours.${i}`, editing)}>
                  <dt>
                    <Editable sid={sec.id} path={`hours.${i}.days`} value={String(h.days ?? '')} placeholder="Days" />
                  </dt>
                  <dd>
                    {editing || hoursWords(String(h.time ?? '')) === String(h.time ?? '') ? (
                      <Editable sid={sec.id} path={`hours.${i}.time`} value={String(h.time ?? '')} placeholder="Hours" />
                    ) : (
                      <>
                        <span className="plain-only">{hoursWords(String(h.time))}</span>
                        <span className="own-css-only" data-part="hours.time">{String(h.time)}</span>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {(note || editing) && <Editable sid={sec.id} path="note" value={note} as="p" mode="multi" className={s.hoursNote} placeholder="Note under the hours (optional)" block={at(sec, 'note', editing)} />}
          {(address || editing) && <Editable sid={sec.id} path="address" value={address} as="p" mode="multi" className={s.hoursAddress} placeholder="Address" block={at(sec, 'address', editing)} />}
          {phone && tel && !editing ? (
            <p className={s.hoursPhone} {...at(sec, 'phone', editing)}>
              <a href={tel}>{phone}</a>
            </p>
          ) : (
            (phone || editing) && <Editable sid={sec.id} path="phone" value={phone} as="p" className={s.hoursPhone} placeholder="Phone" block={at(sec, 'phone', editing)} />
          )}
        </div>
        {pin ? (
          <div className={s.hoursMap} {...at(sec, 'pin', editing)}>
            <MapView sid={sec.id} pin={pin} title={title || 'Map'} ratio={RATIO_CSS[sec.layout.ratio ?? 'square']} editing={editing} />
          </div>
        ) : null}
      </div>
    </Frame>
  );
}

function Gallery({ sec, level, editing, titleId }: Props) {
  const { columns = '3', ratio = 'portrait' } = sec.layout;
  // Keep each photo's place in the full list: editing and moving refer to it.
  const photos = list(sec, 'photos')
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => typeof p.image === 'string' && p.image);
  const title = str(sec, 'title');
  if (!photos.length && !editing) return null;
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} id={titleId} block={at(sec, 'title', editing)} />}
      {photos.length === 0 ? (
        <p className={s.empty}>Add photos in the panel on the right.</p>
      ) : (
        <ul className={s.gallery} data-cols={columns}>
          {photos.map(({ p, i }) => (
            <li key={i} data-item={`photos.${i}`} {...at(sec, `photos.${i}`, editing)}>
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
            <blockquote {...at(sec, 'text', editing)}>
              <p>
                &ldquo;<Editable sid={sec.id} path="text" value={text} mode="multi" placeholder="Quote" />&rdquo;
              </p>
            </blockquote>
            {(cite || editing) && (
              <figcaption {...at(sec, 'cite', editing)}>
                <Editable sid={sec.id} path="cite" value={cite} placeholder="Who said it (optional)" />
              </figcaption>
            )}
          </figure>
        )}
        <Buttons sec={sec} keys={['primary', 'secondary']} className={cx(s.quoteButtons, !text && s.quoteButtonsOnly, left && s.buttonsLeft)} editing={editing} />
      </ScrollReveal>
    </Frame>
  );
}

function Faq({ sec, level, editing }: Props) {
  const title = str(sec, 'title');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} block={at(sec, 'title', editing)} />}
      <div className={s.faq}>
        {list(sec, 'items').map((it, i) => (
          <details key={i} className={s.faqItem} open={editing || undefined} data-item={`items.${i}`} {...at(sec, `items.${i}`, editing)}>
            <summary>
              <Editable sid={sec.id} path={`items.${i}.q`} value={String(it.q ?? '')} placeholder="Question" />
            </summary>
            <Editable sid={sec.id} path={`items.${i}.a`} value={String(it.a ?? '')} mode="rich" as="div" className={s.faqAnswer} pClassName={s.bodySmall} placeholder="Write the answer here" />
          </details>
        ))}
        {editing && <AddItem sid={sec.id} count={list(sec, 'items').length}>Add a question</AddItem>}
      </div>
    </Frame>
  );
}

function Cta({ sec, level, editing, ctx }: Props) {
  const text = str(sec, 'text');
  return (
    <Frame sec={sec}>
      <div className={s.cta}>
        <Heading level={level} sec={sec} className={s.sectionTitle} block={at(sec, 'title', editing)} />
        {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.ctaText} placeholder="Text (optional)" block={at(sec, 'text', editing)} />}
        {level === 1 && ctx.near}
        <Buttons sec={sec} keys={['primary', 'secondary']} className={sec.layout.align === 'left' ? s.buttonsLeft : s.buttonsCenter} editing={editing} />
      </div>
    </Frame>
  );
}

function Contact({ sec, level, editing, ctx }: Props) {
  const title = str(sec, 'title');
  const text = str(sec, 'text');
  const subLine = str(sec, 'sub');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={s.sectionTitle} />}
      {(text || editing) && <Editable sid={sec.id} path="text" value={text} as="p" mode="multi" className={s.ctaText} placeholder="Text (optional)" />}
      {(subLine || editing) && <Editable sid={sec.id} path="sub" value={subLine} as="p" mode="multi" className={cx(s.ctaText, s.ctaSub)} placeholder="A smaller line (optional)" />}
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
          <Link key={i} href={l.href || '#'} className={it.style === 'outline' ? 'btn-outline' : 'btn'} data-item={`items.${i}`} {...at(sec, `items.${i}`, editing)}>
            <Editable sid={sec.id} path={`items.${i}.link.label`} value={l.label} placeholder="Button words" />
          </Link>
        ))}
      </div>
    </Frame>
  );
}

/** Link list: big buttons one under another (a links page for a social bio). */
function LinkList({ sec, editing }: Props) {
  const shown = list(sec, 'items')
    .map((it, i) => ({ i, l: (it.link as LinkValue | undefined) ?? { label: '', href: '' } }))
    .filter(({ l }) => (l.label && l.href) || editing);
  if (!shown.length) return editing ? <Empty sec={sec} editing>Give each link words and an address in the panel on the right.</Empty> : null;
  return (
    <Frame sec={sec}>
      <ul className={s.linkList}>
        {shown.map(({ i, l }) => (
          <li key={i} data-item={`items.${i}`} {...at(sec, `items.${i}`, editing)}>
            <Link href={l.href || '#'} className={cx('btn', s.linkListBtn)}>
              <Editable sid={sec.id} path={`items.${i}.link.label`} value={l.label} placeholder="Button words" />
            </Link>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

/** A Feed list's names: h2, plain words (p), or h3 for anything else (the default, and lists saved before the setting). */
const nameTag = (v: string): 'h2' | 'h3' | 'p' => (v === 'h2' || v === 'p' ? v : 'h3');

/**
 * A list read from a JSON feed (lib/feed.ts). Every value is text; every address made from one passes safeHref.
 * Hooks for custom CSS: feed-item ([data-id]), feed-name, mark, feed-text, feed-note, feed-badge, feed-line and
 * feed-buttons; a line or badge made from one field carries data-field and data-value (its code).
 */
function FeedList({ sec, shop, level, editing }: Props) {
  const url = str(sec, 'url').trim();
  const feed = own(shop.feeds, feedKey(url, str(sec, 'list').trim()));
  const items = feed?.items ?? [];
  const title = str(sec, 'title');
  const cards = str(sec, 'look') === 'cards';
  const words = codeWords(sec.content.words);
  const nameField = str(sec, 'name').trim() || 'name';
  if (!nameOk(nameField)) return null;
  // Names as (defs.ts): h3 unless set, so a list saved before the setting reads as it did.
  const NameTag = nameTag(str(sec, 'nameAs'));
  const mark = str(sec, 'mark');
  const lines = list(sec, 'lines').map((l) => (typeof l.template === 'string' ? l.template : '')).filter(Boolean);
  const buttons = list(sec, 'buttons').map((b) => ({ label: String(b.label ?? ''), href: String(b.href ?? ''), text: b.style === 'text', when: String(b.when ?? ''), aria: typeof b.aria === 'string' ? b.aria : '' }));
  if (!items.length) {
    if (!editing) return null;
    return (
      <Empty sec={sec} editing>
        {!url ? 'Add the address of a JSON file in the panel on the right.' : feed?.error ? `The list can’t be shown: ${feed.error}` : 'The list shows here once the preview reloads.'}
      </Empty>
    );
  }
  const { columns = '2' } = sec.layout;
  const coded = (template: string, item: FeedItem) => {
    const field = soleField(template);
    return field ? { 'data-field': field, 'data-value': get(item, field) } : {};
  };
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} />}
      <ul className={cx(s.feedList, cards && s.feedCards)} style={{ ['--cols' as string]: columns }} data-look={cards ? 'cards' : 'list'}>
        {items.map((item, i) => {
          const name = get(item, nameField);
          const nameHref = fillHref(str(sec, 'nameLink'), item);
          const nameEl = markParts(name, mark).map((p, j) => (p.marked ? <span key={j} data-part="mark" className={s.feedMark}>{p.text}</span> : <Fragment key={j}>{p.text}</Fragment>));
          const text = fill(str(sec, 'text'), item, words);
          const note = fill(str(sec, 'note'), item, words);
          const badge = cards ? fill(str(sec, 'badge'), item, words) : '';
          const shown = buttons.filter((b) => b.label && matches(b.when, item)).map((b) => ({ ...b, label: fill(b.label, item, words), href: fillHref(b.href, item), aria: b.aria ? fill(b.aria, item, words) : '' })).filter((b) => b.href);
          return (
            <li key={get(item, 'id') || i} className={s.feedItem} data-part="feed-item" data-id={get(item, 'id') || undefined}>
              <div className={s.feedHead}>
                <NameTag className={s.feedName} data-part="feed-name">
                  {nameHref ? <Link href={nameHref}>{nameEl}</Link> : nameEl}
                </NameTag>
                {badge && <span className={s.feedBadge} data-part="feed-badge" {...coded(str(sec, 'badge'), item)}>{badge}</span>}
              </div>
              {text && <p className={s.feedText} data-part="feed-text">{text}</p>}
              {note && <p className={s.feedNote} data-part="feed-note">{note}</p>}
              {cards &&
                lines.map((t, j) => {
                  const line = fill(t, item, words);
                  return line ? <p key={j} className={s.feedLine} data-part="feed-line" {...coded(t, item)}>{line}</p> : null;
                })}
              {shown.length > 0 && (
                <p className={s.feedButtons} data-part="feed-buttons">
                  {shown.map((b, j) => (
                    <Link key={j} href={b.href!} className={b.text ? s.feedTextLink : 'btn'} aria-label={b.aria || undefined}>
                      {b.label}
                    </Link>
                  ))}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

/** A group key the page can filter by: letters, digits and hyphens. */
const groupKey = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,30}$/.test(v.trim()) ? v.trim() : '');

/**
 * Numbered items, as rows under group headings or as cards with a picture, numbered from `start`. Every item (and
 * each group of rows) carries data-filter-group, so filter chips on the page show one group at a time across every
 * numbered list. Hooks for custom CSS: num-aside, num-item, num-n, num-name, mark, num-text, num-small, num-links,
 * num-figure, stamp, num-caption, num-group, num-group-title, chips.
 */
function NumberedList({ sec, shop, level, editing, slots }: Props) {
  const title = str(sec, 'title');
  const aside = str(sec, 'aside');
  const intro = str(sec, 'intro');
  const cards = str(sec, 'look') === 'cards';
  const start = Math.max(0, Math.min(9999, Number.parseInt(str(sec, 'start'), 10) || 1));
  const mark = str(sec, 'mark');
  const arrows = sec.content.arrows === true;
  const groups = list(sec, 'groups').map((g) => ({ key: groupKey(g.key), label: String(g.label ?? '') })).filter((g) => g.key);
  const items = list(sec, 'items').map((it, i) => ({ it, i, n: start + i, group: groupKey(it.group) }));
  if (!items.length && !editing) return null;
  const nameOf = (it: ListItem, i: number) => {
    const name = String(it.name ?? '');
    const l = (it.link as LinkValue | undefined) ?? { label: '', href: '' };
    const href = l.href ? safeHref(l.href) : null;
    const words = editing ? (
      <Editable sid={sec.id} path={`items.${i}.name`} value={name} placeholder="Name" />
    ) : (
      markParts(name, mark).map((p, j) => (p.marked ? <span key={j} data-part="mark" className={s.feedMark}>{p.text}</span> : <Fragment key={j}>{p.text}</Fragment>))
    );
    const away = arrows && !!href && /^https:/i.test(href);
    return (
      <h3 className={s.numName} data-part="num-name">
        {href ? (
          <Link href={href}>
            {words}
            {away && <span className={s.numArrow} aria-hidden="true"> ↗</span>}
          </Link>
        ) : (
          words
        )}
      </h3>
    );
  };
  const linksOf = (it: ListItem) => {
    const shown = [it.primary, it.secondary].map((l) => (l as LinkValue | undefined) ?? { label: '', href: '' }).map((l) => ({ label: l.label, href: l.href ? safeHref(l.href) : null })).filter((l) => l.label && l.href);
    return shown.length ? (
      <p className={s.numLinks} data-part="num-links">
        {shown.map((l, j) => (
          <Link key={j} href={l.href!} className={j === 0 ? s.numGo : undefined}>
            {l.label}
          </Link>
        ))}
      </p>
    ) : null;
  };
  const item = ({ it, i, n, group }: (typeof items)[number]) => {
    const text = String(it.text ?? '');
    const small = String(it.small ?? '');
    const image = typeof it.image === 'string' ? it.image : '';
    const stamp = String(it.stamp ?? '');
    const caption = String(it.caption ?? '');
    // A piece publiSH made for the site (lib/html-snippets.ts) in place of the picture: already cleaned on the server,
    // read by own key only, like the HTML block. A name the page has no snippet for falls back to the picture. Cards
    // only: rows draw no figure.
    // Within the page's snippet budget only (PageView slots); past it the card shows its picture.
    const snipId = slots.get(`${sec.id}:${i}`) ?? '';
    const snippet = snipId ? own(shop.snippets, snipId) : undefined;
    const html = typeof snippet === 'string' && snippet ? snippet : '';
    return (
      <li key={i} data-item={`items.${i}`} className={cards ? s.numCard : s.numRow} data-part="num-item" data-filter-group={group || undefined}>
        {cards && (html || image || stamp || caption) && (
          <figure className={s.numFigure} data-part="num-figure">
            {html ? <div data-part="num-snippet" dangerouslySetInnerHTML={{ __html: html }} /> : image && <Photo src={image} alt={String(it.imageAlt ?? '')} ratio="16 / 10" sizes="(max-width: 860px) 100vw, 50vw" focus={focusOf(it)} />}
            {(stamp || caption) && (
              <figcaption className={s.numStrip}>
                {stamp && <span className={s.numStamp} data-part="stamp">{stamp}</span>}
                {caption && <span data-part="num-caption">{caption}</span>}
              </figcaption>
            )}
          </figure>
        )}
        <div className={s.numHead}>
          <span className={s.numN} data-part="num-n">{n}.</span>
          {nameOf(it, i)}
        </div>
        {(text || editing) && <Editable sid={sec.id} path={`items.${i}.text`} value={text} mode="rich" as="div" className={s.numText} pClassName={s.numP} placeholder="Words" />}
        {small && <p className={s.numSmall} data-part="num-small">{inlineNodes(parseInline(small))}</p>}
        {linksOf(it)}
      </li>
    );
  };
  // Rows: the items with no group first, then each group under its heading (in the order of Groups).
  const loose = items.filter((x) => !x.group || !groups.some((g) => g.key === x.group));
  return (
    <Frame sec={sec}>
      <div className={s.numTop}>
        <div>
          <div className={s.numTitleRow}>
            {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} />}
            {aside && <span className={s.numAside} data-part="num-aside" aria-hidden="true">{aside}</span>}
          </div>
          {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={s.numIntro} placeholder="An opening line" />}
        </div>
        {sec.content.chips === true && groups.length > 0 && <FilterChips all={str(sec, 'allLabel') || 'All'} groups={groups} own={items.length} />}
      </div>
      {cards ? (
        <ol className={s.numCards} style={{ ['--cols' as string]: sec.layout.columns ?? '2' }} start={start}>
          {items.map(item)}
        </ol>
      ) : (
        <>
          {loose.length > 0 && <ol className={s.numRows} start={loose[0].n}>{loose.map(item)}</ol>}
          {groups.map((g) => {
            const mine = items.filter((x) => x.group === g.key);
            if (!mine.length) return null;
            return (
              <div key={g.key} className={s.numGroup} data-part="num-group" data-filter-group={g.key}>
                <h3 className={s.numGroupTitle} data-part="num-group-title">{g.label}</h3>
                <ol className={s.numRows} start={mine[0].n}>{mine.map(item)}</ol>
              </div>
            );
          })}
        </>
      )}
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
          <Photo src={image} alt={str(sec, 'imageAlt')} ratio={RATIO_CSS[ratio]} sizes={width === 'narrow' ? '(max-width: 860px) 100vw, 720px' : '100vw'} focus={focusOf(sec.content)} block={at(sec, 'image', editing, 'photo')} />
        ) : (
          <div className={s.photoBlank} style={{ aspectRatio: RATIO_CSS[ratio] }}>
            <p className={s.empty}>Add a photo in the panel on the right.</p>
          </div>
        )}
        {(caption || editing) && (
          <figcaption {...at(sec, 'caption', editing)}>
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

/** Share buttons for this page (lib/share-buttons.ts): only while they are on in Settings, so the route set ctx.share. */
function Share({ sec, ctx, editing }: Props) {
  if (!ctx.share) return <Empty sec={sec} editing={editing}>{ctx.shareNote ?? 'Share buttons show here once they are on in Settings → Share buttons.'}</Empty>;
  const label = str(sec, 'label');
  return (
    <Frame sec={sec}>
      <ShareButtons
        target={ctx.share.target}
        name={label || 'Share'}
        label={label || editing ? <Editable sid={sec.id} path="label" value={label} placeholder="Share" /> : undefined}
        preview={editing || ctx.share.preview}
      />
    </Frame>
  );
}

function Spacer({ sec }: Props) {
  return <Frame sec={sec}>{sec.content.line ? <hr className={s.rule} /> : <div aria-hidden="true" />}</Frame>;
}

/**
 * A snippet publiSH wrote for the site (lib/html-snippets.ts). The markup arrives already cleaned on the server
 * (snippetsForPage, every time the page is drawn) and is read from shop.snippets by own key only; nothing here
 * cleans or builds HTML, so the sanitizer never reaches the browser. Hook for custom CSS: data-part="html".
 */
function HtmlBlock({ sec, shop, editing, slots }: Props) {
  const id = str(sec, 'snippet').trim();
  const html = own(shop.snippets, id);
  if (id && !slots.has(sec.id) && typeof html === 'string' && html) {
    return <Empty sec={sec} editing={editing}>{`This page already shows ${MAX_SNIPPET_USES} HTML snippets, so this one shows nothing.`}</Empty>;
  }
  if (typeof html !== 'string' || !html) {
    return (
      <Empty sec={sec} editing={editing}>
        {!id ? 'Name a snippet in the panel on the right.' : `No snippet called “${id}” is loaded. Check the short name; a snippet saved since the preview opened shows once it reloads.`}
      </Empty>
    );
  }
  return (
    <Frame sec={sec}>
      <div data-part="html" dangerouslySetInnerHTML={{ __html: html }} />
    </Frame>
  );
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
        <Link href={`/piece/${signature.slug}`} className={s.heroImage} aria-label={`${signature.name}, ${menuPrice(signature.price)}${wasPriceFor(signature) ? `, was ${menuPrice(wasPriceFor(signature)!)}` : ''}`}>
          <Photo src={signature.images[0]} alt="" priority={level === 1} sizes="(max-width: 860px) 100vw, 58vw" zoom />
          <span className={s.heroCaption}>
            <span>{signature.name}</span>
            <span><Price piece={signature} format={menuPrice} /></span>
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
        <MenuCard view={shop.view} ratings={shop.ratings} brand={shop.brand} sample={shop.sample} sign={shop.sign} />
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

function PieceGallery({ sec, shop, level, editing, shopHere }: Props) {
  if (!shop.view) return <Empty sec={sec} editing={editing}>The pieces gallery shows here once a menu is current.</Empty>;
  const { courses, pieces } = shop.view;
  const signature = courses[courses.length - 1]?.pieces[0] ?? pieces[0];
  const titleId = `${sec.id}-title`;
  return (
    <Frame sec={sec} shopHere={shopHere}>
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
                    <span className={s.tilePrice}><Price piece={piece} format={menuPrice} /></span>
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

/**
 * An ordinary shop grid (any goods business): the current collection's products as cards, one row
 * per category with a jump list above. `id="products"` is what "/#products" links point at.
 */
function Products({ sec, shop, level, editing, shopHere }: Props) {
  if (!shop.view) return <Empty sec={sec} editing={editing}>Products show here once a collection is current.</Empty>;
  const { columns = '3', ratio = 'square' } = sec.layout;
  const n = Number(columns);
  const title = str(sec, 'title');
  const intro = str(sec, 'intro');
  const titleId = `${sec.id}-title`;
  const groups = shop.view.courses.filter((c) => c.pieces.length);
  const many = groups.length > 1;
  return (
    <Frame sec={sec} id="products" shopHere={shopHere}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.featuresTitle)} id={titleId} />}
      {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={s.productsIntro} placeholder="Text under the heading (optional)" />}
      {many && (
        <nav aria-label="Categories" className={s.productChips}>
          {/* They lead down the page, they don't sort it. */}
          <span className={cx(s.productJump, 'plain-only')} aria-hidden="true">Jump to</span>
          {/* The first group is right under this: a press on it would seem to do nothing. */}
          {groups.map((c, i) => (
            <a key={c.name} href={`#${sec.id}-c${i}`} className={cx(s.productChip, i === 0 && 'own-css-only')}>
              {c.name}
            </a>
          ))}
        </nav>
      )}
      {groups.map((c, i) => (
        <div key={c.name} id={many ? `${sec.id}-c${i}` : undefined} className={s.productGroup}>
          {many && <h3 className={s.productGroupTitle}>{c.name}</h3>}
          <ul className={s.gallery} data-cols={columns} aria-label={many ? c.name : undefined} aria-labelledby={!many && title ? titleId : undefined}>
            {c.pieces.map((p, k) => {
              const stock = stockShort(p);
              const body = (
                <>
                  <Photo src={p.images[0]} alt="" ratio={RATIO_CSS[ratio]} sizes={`(max-width: 860px) 50vw, ${Math.round(100 / n)}vw`} zoom />
                  <span className={s.productName}>{p.name}</span>
                  {p.short && <span className={s.productShort}>{p.short}</span>}
                  <span className={s.productPrice}><Price piece={p} format={menuPrice} />{!shop.sample && <span className={cx(s.productGo, 'plain-only')} aria-hidden="true">See it</span>}</span>
                  {stock && <span className={s.tileStock}>{stock}</span>}
                </>
              );
              return (
                <li key={p.slug}>
                  <ScrollReveal delay={(k % n) * 70}>
                    {/* A template's sample products have no pages of their own. */}
                    {shop.sample ? <div className={s.productCard}>{body}</div> : <Link href={`/piece/${p.slug}`} className={s.productCard}>{body}</Link>}
                  </ScrollReveal>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Frame>
  );
}

function ClassesSection({ sec, shop, level, editing }: Props) {
  const list = shop.classes ?? [];
  if (!list.length) return <Empty sec={sec} editing={editing}>Classes you add in Admin → Classes show here, with their next date.</Empty>;
  const title = str(sec, 'title');
  const intro = str(sec, 'intro');
  const all = str(sec, 'linkLabel');
  const ratio = RATIO_CSS[sec.layout.ratio ?? 'landscape'];
  const n = Number(sec.layout.columns ?? '3');
  return (
    <Frame sec={sec}>
      {(title || editing) && <Heading level={level} sec={sec} className={cx(s.sectionTitle, s.priceTitle)} />}
      {(intro || editing) && <Editable sid={sec.id} path="intro" value={intro} as="p" mode="multi" className={s.priceIntro} placeholder="Text under the heading (optional)" />}
      <ul className={s.features} data-cols={sec.layout.columns ?? '3'}>
        {list.map((c, i) => {
          const inner = (
            <>
              <Photo src={c.image} alt="" ratio={ratio} sizes={`(max-width: 860px) 100vw, ${Math.round(100 / n)}vw`} />
              <h3 className={cx(s.featureTitle, s.featureTitleImg)}>{c.name}</h3>
              {c.summary && <p className={s.featureText}>{c.summary}</p>}
              <p className={s.classMeta}>
                {c.when} · {c.price}
                {c.full ? ' · Full' : ''}
              </p>
            </>
          );
          return (
            <li key={c.slug} style={{ ['--k' as string]: i % n }}>
              {shop.sample || editing ? <div className={s.classCard}>{inner}</div> : <Link href={`/classes/${c.slug}`} className={s.classCard}>{inner}</Link>}
            </li>
          );
        })}
      </ul>
      {(all || editing) && (
        <p style={{ marginTop: 28 }}>
          <Link href="/classes" className={s.textLink}>
            <Editable sid={sec.id} path="linkLabel" value={all} placeholder="Link to all classes" /> <ArrowRight size={16} weight="light" aria-hidden="true" />
          </Link>
        </p>
      )}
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

function BoardSection({ sec, level, editing }: Props) {
  const image = str(sec, 'image');
  const study = studyVisualFor(image);
  const backdrop = image && (
    <>
      <Photo src={image} alt="" priority={level === 1} sizes="100vw" />
      {study && !editing && <SceneAtmosphere art={study} />}
    </>
  );
  return (
    <Frame sec={sec}>
      <MovableBoard composition={sectionBoard(sec.content)} level={level} editing={editing} sectionId={sec.id} backdrop={backdrop} />
    </Frame>
  );
}

function CanvasSection({ sec, level, editing }: Props) {
  return (
    <Frame sec={sec}>
      <FreeCanvas sec={sec} level={level} editing={editing} />
    </Frame>
  );
}

export const RENDERERS: Record<string, (p: Props) => React.ReactNode> = {
  hero: Hero,
  movableBoard: BoardSection,
  canvas: CanvasSection,
  text: Text,
  imageText: ImageText,
  features: Features,
  gallery: Gallery,
  buttons: ButtonRow,
  linkList: LinkList,
  feedList: FeedList,
  numberedList: NumberedList,
  photo: OnePhoto,
  divider: Divider,
  map: MapSection,
  scene: Scene,
  video: Video,
  quote: Quote,
  faq: Faq,
  reviews: Reviews,
  priceList: PriceList,
  hours: Hours,
  newsletter: Newsletter,
  cta: Cta,
  contact: Contact,
  spacer: Spacer,
  share: Share,
  htmlBlock: HtmlBlock,
  menuHero: MenuHero,
  menuCard: MenuCardSection,
  pieceGallery: PieceGallery,
  products: Products,
  guestBook: GuestBook,
  classes: ClassesSection,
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
    // A free canvas holds its headings in its pieces.
    if (sec.type === 'canvas' && list(sec, 'pieces').some((p) => p.kind === 'heading' && p.text)) return sec.id;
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
  const headingIds = sectionHeadingIds(doc.sections, SECTION_DEFS);
  // The page's snippet budget, spent in page order on the page as drawn (shared sections included).
  const slots = snippetSlots(doc);
  const shopId = shopSection(doc);
  const accent = ctx.piece?.menu.accent ?? ctx.pastMenu?.view.menu.accent ?? shop.view?.menu.accent;
  return (
    <div className={shop.storefront === 'drop' && ctx.copyright ? legalPage(doc.sections) : undefined} style={accent ? { ['--season' as string]: accent } : undefined}>
      {!h1 && <h1 className="sr-only">{title}</h1>}
      {doc.sections
        .filter((sec) => !sec.hidden)
        .map((sec) => {
          // A drop shop draws some kinds its own way (components/storefront/drop/sections.tsx).
          const R = (shop.storefront === 'drop' && dropRenderer(sec, ctx)) || RENDERERS[sec.type];
          if (!R) return null;
          const node = <R sec={sec} titleId={headingIds.get(sec.id)} shop={shop} level={sec.id === h1 ? 1 : 2} editing={editing} ctx={ctx} slots={slots} shopHere={sec.id === shopId} />;
          return wrap ? wrap(sec, node) : <Fragment key={sec.id}>{node}</Fragment>;
        })}
    </div>
  );
}
