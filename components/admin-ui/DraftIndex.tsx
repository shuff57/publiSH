import { IMAGE_URL } from '@/lib/catalog-validate';
import { getProfile, setupAnswers } from '@/lib/site-profile';
import { getD1 } from '@/lib/db';
import { hasOrderPolicies, ORDER_POLICY_PATHS } from '@/lib/legal';
import { productGroup, shopWords } from '@/lib/shop-words';
import { site } from '@/lib/site';
import { PAGE_INFO, PAGE_KEYS, pageInfo } from '@/components/site-sections/defaults';
import UnfinishedWork, { UnfinishedLink } from './UnfinishedWork';

// The landing pages only need ids to merge private edits with team drafts.
// Never send the whole product catalogue to a page just to show its count.
export default async function DraftIndex({ from, setupSections }: {
  from?: 'pages' | 'pieces' | 'menus'; setupSections?: number;
}) {
  const db = getD1();
  const s = site();
  const hidden = 'FROM products WHERE visible = 0 AND archived_at IS NULL AND private_token IS NULL';
  const [records, menus, productCount, products, setup] = await Promise.all([
    db.prepare('SELECT key, title, slug, draft IS NOT NULL AS shared FROM site_pages WHERE slug IS NOT NULL OR draft IS NOT NULL ORDER BY created_at, key')
      .all<{ key: string; title: string | null; slug: string | null; shared: number }>().then(rows => rows.results),
    s.noShop ? [] : db.prepare("SELECT id, title FROM menus WHERE status = 'draft' ORDER BY id DESC")
      .all<{ id: number; title: string }>().then(rows => rows.results),
    !s.noShop && from ? db.prepare('SELECT COUNT(*) AS total ' + hidden).first<number>('total') : 0,
    s.noShop || from ? [] : db.prepare("SELECT id, name, price, images = '[]' AS needsPhoto " + hidden + ' ORDER BY id DESC')
      .all<{ id: number; name: string; price: number; needsPhoto: number }>().then(rows => rows.results),
    // Pages already has this count. Other sections only pass the count to the client, never the answers.
    setupSections ?? getProfile(db, url => IMAGE_URL.test(url) && !url.startsWith('https://'))
      .then(stored => stored.failed || stored.submittedAt ? 0 : setupAnswers(stored.profile).filter(Boolean).length),
  ]);
  const shared = new Set(records.filter(row => row.shared).map(row => row.key));
  const words = shopWords(s);
  const pages = [
    ...PAGE_KEYS.filter(key => hasOrderPolicies() || !ORDER_POLICY_PATHS.includes(PAGE_INFO[key].path))
      .map(key => ({ key, name: pageInfo(key, words).name, shared: shared.has(key) })),
    ...records.filter(row => row.slug !== null).map(row => ({ key: row.key, name: row.title || row.slug || 'Untitled page', shared: !!row.shared })),
  ];
  return from
    ? <UnfinishedLink setup={setup} from={from} pages={pages} menuIds={menus.map(menu => String(menu.id))} productCount={productCount ?? 0} />
    : <UnfinishedWork siteName={s.name} setup={setup} pages={pages} products={products} menus={menus} menuName={productGroup(s).name} />;
}
