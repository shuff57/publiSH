'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { menuPrice } from '@/lib/format';
import type { Course, Piece } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

function stockText(p: Piece): string {
  const s = p.stock;
  if (s.kind === 'limited') return `${s.remaining} of ${s.total} left`;
  if (s.kind === 'in-stock') return s.qty > 0 ? `${s.qty} on hand` : 'Sold out';
  return `Made to order, ${s.leadDays} days`;
}

/**
 * Pieces on one menu, grouped by course. Up/down arrows move a piece within its course and
 * save the new order right away (arrows instead of drag, so it works one-handed on a phone).
 */
export default function MenuPieceList({ menuId, courses }: { menuId: number | null; courses: Course[] }) {
  const router = useRouter();
  const [order, setOrder] = useState(courses);
  const [error, setError] = useState<string | null>(null);

  async function move(ci: number, pi: number, by: -1 | 1) {
    const next = order.map((c) => ({ ...c, pieces: [...c.pieces] }));
    const list = next[ci].pieces;
    [list[pi], list[pi + by]] = [list[pi + by], list[pi]];
    setOrder(next);
    setError(null);
    const res = await fetch(`/api/admin/menus/${menuId}/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: next.flatMap((c) => c.pieces.map((p) => p.id)) }),
    });
    if (!res.ok) {
      setOrder(order);
      setError('Could not save the new order. Try again.');
    } else {
      router.refresh();
    }
  }

  return (
    <div>
      {error && <p className={ui.help} style={{ color: 'var(--form-error-text)' }} role="alert">{error}</p>}
      {order.map((course, ci) => (
        <div key={course.name || ci}>
          {course.name && <h3 className={ui.course}>{course.name}</h3>}
          <ul className={ui.rows}>
            {course.pieces.map((p, pi) => (
              <li key={p.id} className={ui.row}>
                <Link href={`/admin/pieces/${p.id}`} className={ui.rowLink}>
                  <span className={ui.thumb}>
                    <Photo src={p.images[0]} alt="" ratio="4 / 5" sizes="56px" />
                  </span>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>{p.name}</span>
                    <span className={ui.rowMeta}>
                      {menuPrice(p.price)} &middot; {stockText(p)}{' '}
                      {!p.visible && <span className={`${ui.badge} ${ui.badgeHidden}`}>Hidden</span>}
                    </span>
                  </span>
                </Link>
                {menuId !== null && course.pieces.length > 1 && (
                  <span className={ui.rowOrder}>
                    <button type="button" className={ui.iconBtn} onClick={() => move(ci, pi, -1)} disabled={pi === 0} aria-label={`Move ${p.name} up`}>
                      <ArrowUp size={16} />
                    </button>
                    <button type="button" className={ui.iconBtn} onClick={() => move(ci, pi, 1)} disabled={pi === course.pieces.length - 1} aria-label={`Move ${p.name} down`}>
                      <ArrowDown size={16} />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
