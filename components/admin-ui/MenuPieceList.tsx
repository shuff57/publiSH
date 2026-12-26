'use client';
import { productGroup } from '@/lib/shop-words';
import { useSite } from '@/components/SiteProvider';
import Choices from '@/components/admin-ui/Choices';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, CaretRight, PencilSimple } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import JustAdded from './JustAdded';
import { useProductDraft } from './NewProductDraft';
import { menuPrice } from '@/lib/format';
import { productState } from '@/lib/product-state';
import type { Course, MenuStatus, Piece } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from '@/app/(admin)/admin/pieces/pieces.module.css';

function stockText(p: Piece): string | null {
  const s = p.stock;
  // Saved for later before the owner said how many.
  if (!p.visible && s.kind === 'in-stock' && !s.qty) return null;
  if (s.kind === 'limited') return `${s.remaining} of ${s.total} left`;
  if (s.kind === 'in-stock') return s.qty > 0 ? `${s.qty} left` : 'Sold out';
  return `Made to order, about ${s.leadDays} ${s.leadDays === 1 ? 'day' : 'days'}`;
}

/** Shown at once: a small shop sees everything it sells, the new product too. */
const LIST = 12;

/**
 * Pieces on one menu, grouped by course. Up/down arrows move a piece within its course and
 * save the new order right away (arrows instead of drag, so it works one-handed on a phone).
 */
export default function MenuPieceList({ menuId, status, courses }: { menuId: number | null; status?: MenuStatus; courses: Course[] }) {
  const router = useRouter();
  const { saved } = useProductDraft();
  const added = saved?.what === 'new' ? saved.id : null;
  const [reorder, setReorder] = useState(false);
  const [order, setOrder] = useState(courses);
  const group = productGroup(useSite());
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const canArrange = order.some(c => c.pieces.length > 1);
  const categories = order.map((course, ci) => ({
    ...course, ci, pieces: course.name.toLowerCase().includes(query)
      ? course.pieces : course.pieces.filter(p => p.name.toLowerCase().includes(query)),
  })).filter(course => !query || course.pieces.length);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function move(ci: number, pi: number, by: -1 | 1) {
    const next = order.map((c) => ({ ...c, pieces: [...c.pieces] }));
    const list = next[ci].pieces;
    [list[pi], list[pi + by]] = [list[pi + by], list[pi]];
    setBusy(true);
    setOrder(next);
    setError(null);
    const res = await fetch(`/api/admin/menus/${menuId}/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: next.flatMap((c) => c.pieces.map((p) => p.id)) }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setOrder(order);
      setError('That move was not saved. Try again.');
    } else {
      router.refresh();
    }
  }

  return (
    <div>
      {/* A handful is read at a glance; a search box over it is one more thing to understand. */}
      {!reorder && order.reduce((n, course) => n + course.pieces.length, 0) > 8 && <label className={ui.field}>
        Find a product
        <input type="search" aria-describedby={menuId === null ? 'loose' : 'menu-' + menuId} className={ui.input} value={search} placeholder="Type its name or its kind" onChange={e => setSearch(e.target.value)} />
      </label>}
      {menuId !== null && <details className={ui.menuActions} onToggle={event => {
        if (!event.currentTarget.open) setReorder(false);
      }}>
        <summary>Rename or move</summary>
        <div className={ui.reorder}>
          <Link className={ui.secondary} href={'/admin/menus/' + menuId}>Rename it or change its dates</Link>
          {canArrange && <button type="button" className={ui.secondary} aria-pressed={reorder} onClick={() => { setSearch(''); setReorder(!reorder); }}>
            {reorder ? 'Done moving products' : 'Move products up or down'}
          </button>}
          {reorder && <span role="status">{busy ? 'Saving…' : 'Use the arrows. Each move saves automatically.'}</span>}
        </div>
      </details>}
      {error && (
        <p className={ui.help} style={{ color: 'var(--form-error-text)' }} role="alert">
          {error}
        </p>
      )}
      {!categories.length && query && <p role="status">No matches. Try a shorter name.</p>}
      <Choices key={query} noun="groups" pageSize={LIST} initialIndex={Math.max(0, categories.findIndex((c) => c.pieces.some((p) => p.id === added)))}>
        {categories.map(({ ci, ...course }) => (
          <div key={course.name || ci}>
            {course.name && <h3 className={ui.course}>{course.name}</h3>}
            <Choices as="ul" noun="products" className={ui.rows} pageSize={LIST} initialIndex={Math.max(0, course.pieces.findIndex((p) => p.id === added))}>
              {course.pieces.map((p, pi) => {
                const state = productState(p.visible, status, group.noun);
                return <li key={p.id} className={ui.row} data-added={p.id === added || undefined}>
                  <Link href={`/admin/pieces/${p.id}`} className={ui.rowLink}>
                    <span className={ui.thumb}>
                      <Photo src={p.images[0]} alt="" ratio="4 / 5" sizes="56px" />
                    </span>
                    <span className={ui.rowText}>
                      <span className={ui.rowName}>{p.name}{p.id === added && <> <JustAdded /></>}</span>
                      <span className={ui.rowMeta}>
                        {[menuPrice(p.price), stockText(p)].filter(Boolean).join(' · ')}
                        <span className={styles.state} data-on={state.inShop || undefined}>{state.text}{!p.visible && !p.images.length && ' It needs a photo.'}</span>
                      </span>
                    </span>
                    <CaretRight size={18} aria-hidden />
                  </Link>
                  {!reorder && (
                    <Link href={`/admin/pieces/${p.id}?edit=quick`} className={ui.quickEdit}
                      aria-label={'Change the price of ' + p.name + ', or how many you have'}><PencilSimple size={20} aria-hidden />Change the price</Link>
                  )}
                  {reorder && menuId !== null && course.pieces.length > 1 && (
                    <span className={ui.rowOrder}>
                      <button
                        type="button"
                        className={ui.iconBtn}
                        onClick={() => move(ci, pi, -1)}
                        disabled={busy || pi === 0}
                        aria-label={`Move ${p.name} up`}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        type="button"
                        className={ui.iconBtn}
                        onClick={() => move(ci, pi, 1)}
                        disabled={busy || pi === course.pieces.length - 1}
                        aria-label={`Move ${p.name} down`}
                      >
                        <ArrowDown size={16} />
                      </button>
                    </span>
                  )}
                </li>;
              })}
            </Choices>
          </div>
        ))}
      </Choices>
    </div>
  );
}
