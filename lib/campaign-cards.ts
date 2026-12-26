// Email campaigns: the piece and class cards, read as the storefront shows them. Relative imports only: the Worker's
// scheduled run (lib/campaign-run.ts) makes the same cards as the editor's preview and the test send.
import { getPublicClass, listPublicClasses } from './classes';
import type { Block, Card } from './campaign-blocks';

/**
 * A piece its card may show: exactly the ones with a public page (lib/catalog.ts getPublicPiece: visible, not archived,
 * on a menu that isn't a draft), and never a private listing.
 */
const PUBLIC_PIECE = `FROM products p JOIN menus m ON m.id = p.menu_id
  WHERE p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL AND m.status != 'draft'`;

export interface CardOption {
  slug: string;
  name: string;
}

/** What the editor offers for cards: public pieces, and the classes visitors can book now (lib/classes.ts). */
export async function cardOptions(db: D1Database): Promise<{ products: CardOption[]; classes: CardOption[] }> {
  const [p, c] = await Promise.all([
    db.prepare(`SELECT p.slug AS slug, p.name AS name ${PUBLIC_PIECE} ORDER BY p.name LIMIT 300`).all<CardOption>().catch(() => ({ results: [] as CardOption[] })),
    listPublicClasses(db).catch(() => []),
  ]);
  return { products: p.results ?? [], classes: c.map((x) => ({ slug: x.slug, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** The pieces and classes the blocks name, as the storefront shows them: hidden, private, draft-menu, archived and unbookable ones left out. */
export async function cardsFor(db: D1Database, blocks: Block[]): Promise<{ products: Map<string, Card>; classes: Map<string, Card> }> {
  const products = new Map<string, Card>();
  const classes = new Map<string, Card>();
  const want = (t: 'product' | 'class') => [...new Set(blocks.filter((b) => b.type === t).map((b) => (b as { slug: string }).slug))];
  for (const slug of want('product')) {
    const p = await db
      .prepare(`SELECT p.slug AS slug, p.name AS name, p.price AS price, p.images AS images ${PUBLIC_PIECE} AND p.slug = ?`)
      .bind(slug)
      .first<{ slug: string; name: string; price: number; images: string }>()
      .catch(() => null);
    if (!p) continue;
    let image = '';
    try {
      const imgs = JSON.parse(p.images) as unknown;
      if (Array.isArray(imgs) && typeof imgs[0] === 'string') image = imgs[0];
    } catch {}
    products.set(slug, { name: p.name, price: Number.isFinite(p.price) ? `$${p.price.toFixed(2)}` : '', image, path: `/piece/${encodeURIComponent(p.slug)}` });
  }
  for (const slug of want('class')) {
    // As the Classes page shows it: visible, not archived, and with something left to book.
    const c = await getPublicClass(db, slug).catch(() => null);
    if (!c?.open) continue;
    classes.set(slug, { name: c.name, price: c.priceCents > 0 ? `$${(c.priceCents / 100).toFixed(2)}` : '', image: c.image, path: `/classes/${encodeURIComponent(c.slug)}` });
  }
  return { products, classes };
}

