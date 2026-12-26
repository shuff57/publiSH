// A drop shop's /products: every collection with its pieces, and the header search's results.
import ProductCard from './ProductCard';
import type { MenuView } from '@/lib/catalog-types';
import styles from './products.module.css';

const count = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`;

export default function ProductsPage({ views, query }: { views: MenuView[]; query: string }) {
  const all = views.flatMap((view) => view.pieces.map((piece) => ({ piece, menu: view.menu })));
  const needle = query.toLowerCase();
  const matches = all.filter(({ piece }) => piece.name.toLowerCase().includes(needle) || piece.story.toLowerCase().includes(needle));
  return (
    <div className={`site-container ${styles.page}`}>
      <div className={styles.header}>
        <h1 className={styles.title}>{query ? `Results for “${query}”` : 'All Products'}</h1>
        <span className={styles.count} aria-live="polite">{count(query ? matches.length : all.length)}</span>
      </div>
      {query ? (
        matches.length === 0 ? (
          <div className={styles.empty}>
            <p className={styles.emptyText}>No products match “{query}”.</p>
          </div>
        ) : (
          <div className="jt-product-grid">
            {matches.map(({ piece, menu }) => (
              <ProductCard key={piece.slug} piece={piece} menu={menu} />
            ))}
          </div>
        )
      ) : all.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyText}>No products available at this time.</p>
        </div>
      ) : (
        views.map(({ menu, pieces }) => (
          <section key={menu.id} className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 className={styles.sectionTitle}>{menu.title}</h2>
              {menu.served && <p className={styles.sectionSubtitle}>{menu.served}</p>}
            </div>
            <div className="jt-product-grid">
              {pieces.map((piece) => (
                <ProductCard key={piece.slug} piece={piece} menu={menu} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
