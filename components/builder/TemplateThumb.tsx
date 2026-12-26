// A small drawing of a page, section by section, for the Templates gallery: the shape of each
// section (a big welcome, three columns, a wall of photos...) with the template's own pictures, so
// the cards read like Wix's template previews without rendering the whole page.
import type { PageDoc, Section } from '@/lib/builder/types';
import styles from './TemplateThumb.module.css';

const str = (s: Section, k: string) => (typeof s.content[k] === 'string' ? (s.content[k] as string) : '');
const list = (s: Section, k: string) => (Array.isArray(s.content[k]) ? (s.content[k] as Record<string, unknown>[]) : []);

function Lines({ n = 2, center = false }: { n?: number; center?: boolean }) {
  return (
    <span className={styles.lines} data-center={center || undefined}>
      {Array.from({ length: n }, (_, i) => <span key={i} className={styles.line} />)}
    </span>
  );
}

function Pic({ src, className }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a few-pixel drawing; the template's own file
  return src ? <img src={src} alt="" className={`${styles.pic} ${className ?? ''}`} /> : <span className={`${styles.pic} ${styles.empty} ${className ?? ''}`} />;
}

function Block({ s }: { s: Section }) {
  const tone = s.layout.tone;
  const center = s.layout.align === 'center';
  switch (s.type) {
    case 'hero': {
      const tall = s.layout.height === 'screen' || s.layout.height === 'L';
      return (
        <span className={styles.hero} data-tall={tall || undefined} data-flip={s.layout.imageSide === 'left' || undefined}>
          <span className={styles.heroText}>
            <span className={styles.title} />
            <Lines n={2} />
            <span className={styles.button} />
          </span>
          <Pic src={str(s, 'image')} className={styles.heroPic} />
        </span>
      );
    }
    case 'imageText':
      return (
        <span className={styles.split} data-flip={s.layout.imageSide === 'right' || undefined}>
          <Pic src={str(s, 'image')} />
          <span className={styles.heroText}>
            <span className={styles.subtitle} />
            <Lines n={3} />
          </span>
        </span>
      );
    case 'features': {
      const n = Math.max(1, Math.min(4, Number(s.layout.columns) || 3));
      return (
        <span className={styles.stack} data-tone={tone}>
          <span className={styles.subtitle} />
          <span className={styles.cols} style={{ ['--n' as string]: n }}>
            {Array.from({ length: n }, (_, i) => (
              <span key={i} className={styles.col}>
                {s.content.numbered ? <span className={styles.num}>{i + 1}</span> : <span className={styles.dot} />}
                <Lines n={2} />
              </span>
            ))}
          </span>
        </span>
      );
    }
    case 'gallery': {
      const photos = list(s, 'photos').slice(0, 6);
      return (
        <span className={styles.grid}>
          {(photos.length ? photos : [{}, {}, {}]).map((p, i) => <Pic key={i} src={typeof p.image === 'string' ? p.image : ''} />)}
        </span>
      );
    }
    case 'products':
      return (
        <span className={styles.grid}>
          {[0, 1, 2].map((i) => <Pic key={i} src="" />)}
        </span>
      );
    case 'pastMenus':
    case 'classes':
    case 'pieceGallery':
      return (
        <span className={styles.stack}>
          <span className={styles.subtitle} />
          <span className={styles.cols} style={{ ['--n' as string]: 3 }}>
            {[0, 1, 2].map((i) => <span key={i} className={styles.col}><span className={`${styles.pic} ${styles.empty} ${styles.cardPic}`} /><span className={styles.line} /></span>)}
          </span>
        </span>
      );
    case 'reviews':
    case 'guestBook':
      return (
        <span className={styles.stack} data-center>
          <span className={styles.stars}>★★★★★</span>
          <Lines n={2} center />
        </span>
      );
    case 'newsletter':
      return (
        <span className={styles.stack}>
          <span className={styles.subtitle} />
          <span className={styles.signUp}><span className={styles.field} /><span className={styles.button} /></span>
        </span>
      );
    case 'linkList':
      return <span className={styles.stack}>{[0, 1, 2].map((i) => <span key={i} className={styles.wideButton} />)}</span>;
    case 'hours':
      return (
        <span className={styles.split}>
          <span className={styles.heroText}>
            <span className={styles.subtitle} />
            {[0, 1, 2].map((i) => <span key={i} className={styles.priceRow}><span className={styles.line} /><span className={styles.price} /></span>)}
          </span>
          <span className={`${styles.pic} ${styles.empty}`} data-mark="pin" />
        </span>
      );
    case 'priceList':
    case 'menuCard':
      return (
        <span className={styles.card} data-tone={tone}>
          <span className={styles.subtitle} data-center />
          {[0, 1, 2].map((i) => (
            <span key={i} className={styles.priceRow}><span className={styles.line} /><span className={styles.price} /></span>
          ))}
        </span>
      );
    case 'quote':
      return (
        <span className={styles.stack} data-tone={tone} data-center>
          <span className={styles.quoteMark}>&ldquo;</span>
          <Lines n={2} center />
        </span>
      );
    case 'cta':
    case 'buttons':
      return (
        <span className={styles.stack} data-tone={tone} data-center>
          <span className={styles.subtitle} data-center />
          <span className={styles.button} />
        </span>
      );
    case 'faq':
      return (
        <span className={styles.stack} data-tone={tone}>
          <span className={styles.subtitle} />
          {[0, 1, 2].map((i) => <span key={i} className={styles.faqRow}><span className={styles.line} /><span className={styles.plus}>+</span></span>)}
        </span>
      );
    case 'contact':
      return (
        <span className={styles.stack} data-tone={tone}>
          <span className={styles.subtitle} />
          <span className={styles.field} />
          <span className={styles.field} data-tall />
          <span className={styles.button} />
        </span>
      );
    case 'photo':
      return <Pic src={str(s, 'image')} className={styles.wide} />;
    case 'video':
      return <span className={styles.marked} data-mark="play"><Pic src={str(s, 'cover')} className={styles.wide} /></span>;
    case 'map':
      return <span className={styles.marked} data-mark="pin"><Pic src="" className={styles.wide} /></span>;
    case 'divider':
    case 'spacer':
      return <span className={styles.rule} />;
    default:
      return (
        <span className={styles.stack} data-tone={tone} data-center={center || undefined}>
          <span className={styles.subtitle} data-center={center || undefined} />
          <Lines n={3} center={center} />
        </span>
      );
  }
}

export default function TemplateThumb({ doc }: { doc: PageDoc }) {
  return (
    <span className={styles.thumb} aria-hidden="true">
      <span className={styles.nav}><span className={styles.logo} /><span className={styles.navLinks} /></span>
      {doc.sections.map((s) => <Block key={s.id} s={s} />)}
    </span>
  );
}

/** One section drawn the same way: its shape in the "Add a section" list. */
export function SectionThumb({ section }: { section: Section }) {
  return (
    <span className={styles.section} aria-hidden="true">
      <Block s={section} />
    </span>
  );
}
