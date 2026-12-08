import Link from 'next/link';
import Photo from '@/components/Photo';
import { stockShort } from '@/lib/catalog-format';
import type { MenuView } from '@/lib/catalog-types';
import { menuPrice } from '@/lib/format';
import Stars from '@/components/Stars';
import styles from './MenuCard.module.css';
import { site } from '@/lib/site';

/**
 * The printed menu card: courses, piece names, dotted leaders, prices. On wide screens,
 * hovering a line shows the piece's photo beside the card.
 */
export default function MenuCard({
  view,
  headingLevel = 2,
  ratings,
  brand,
  sample,
  sign,
}: {
  view: MenuView;
  headingLevel?: 1 | 2;
  /** Guest Book star averages by piece id; pieces without ratings show none. */
  ratings?: Record<number, { average: number; count: number }>;
  /** The name at the top when it is not the site's own (a template's sample business). */
  brand?: string;
  /** Made-up products: the lines are not links. */
  sample?: boolean;
  /** The line at the foot of a current menu (ShopWords.sign, worked out on the server); none if empty. */
  sign?: string;
}) {
  const { menu, courses } = view;
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const past = menu.status === 'past';

  return (
    <article className={styles.card} style={{ ['--season' as string]: menu.accent }} data-past={past}>
      <header className={styles.head}>
        <p className={styles.brand}>{brand ?? site().name}</p>
        <Heading className={styles.title}>{menu.title}</Heading>
        <p className={styles.served}>{menu.served}</p>
        <div className={styles.rule} aria-hidden="true"><i /></div>
        {menu.note && <p className={styles.note}>{menu.note}</p>}
      </header>

      {courses.map((course) => (
        <section key={course.name} className={styles.course} aria-label={course.name}>
          <h3 className={styles.courseName}>{course.name}</h3>
          <ul className={styles.list}>
            {course.pieces.map((piece) => {
              const limited = past ? null : stockShort(piece);
              return (
                <li key={piece.slug} className={styles.item}>
                  <Line href={sample ? null : `/piece/${piece.slug}`} className={styles.line}>
                    <span className={styles.name}>{piece.name}</span>
                    <span className={styles.dots} aria-hidden="true" />
                    <span className={styles.price}>{menuPrice(piece.price)}</span>
                    <span className={styles.short}>
                      {ratings?.[piece.id] && (
                        <span className={styles.stars}>
                          <Stars value={ratings[piece.id].average} count={ratings[piece.id].count} size={11} />
                        </span>
                      )}
                      {piece.short}
                      {limited && <span className={styles.limited}>{limited}</span>}
                    </span>
                    <span className={styles.preview} aria-hidden="true">
                      <Photo src={piece.images[0]} alt="" ratio="4 / 5" sizes="220px" />
                    </span>
                  </Line>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {(past || sign) && <footer className={styles.sign}>{past ? 'This menu is no longer served.' : sign}</footer>}
    </article>
  );
}

/** A piece's line: a link to its page, or plain for made-up sample products. */
function Line({ href, className, children }: { href: string | null; className: string; children: React.ReactNode }) {
  return href ? <Link href={href} className={className}>{children}</Link> : <span className={className}>{children}</span>;
}
