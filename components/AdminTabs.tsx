'use client';

import { useDraftMenus } from '@/components/admin-ui/MenuDraft';
import { useProductDraft } from '@/components/admin-ui/NewProductDraft';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { CalendarBlank, Envelope, House, Package, PencilSimple, Receipt, type Icon } from '@phosphor-icons/react';
import header from '@/app/(admin)/admin/admin-layout.module.css';
import styles from './AdminTabs.module.css';

/** One of the everyday places of the admin: in the top bar on a computer and along the bottom on a phone. */
export interface AdminPlace {
  href: string;
  label: string;
  /** Under the icon on a phone, where the full label does not fit. */
  short?: string;
  badge?: number;
  badgeLabel?: string;
  /** Pages with changes visitors can't see yet. */
  unpublished?: number;
}

const ICONS: Record<string, Icon> = { Home: House, 'Edit my site': PencilSimple, Messages: Envelope, Classes: CalendarBlank, Products: Package, Orders: Receipt };
/** A thumb needs room: five fit along the bottom of a small phone, the rest are in the menu. */
const TABS = 5;

// Keep the originating section selected while its owner browses the shared list.
function useAdminSection() {
  const path = usePathname() ?? '';
  const search = useSearchParams();
  if (path === '/admin/pages' && search.get('view') === 'unfinished') {
    const from = search.get('from');
    if (from === 'pieces' || from === 'menus') return '/admin/pieces';
  }
  return path;
}

function isHere(href: string, path: string): boolean {
  if (href === '/admin') return path === '/admin' || path === '/admin/get-started';
  const root = href.startsWith('/admin/pages') ? '/admin/pages' : href;
  return path === root || path.startsWith(root + '/') || (href === '/admin/pieces' && path.startsWith('/admin/menus'));
}

/** Work the owner began and visitors can't see yet, as a small mark with its words for a screen reader. */
function Unfinished({ place, className }: { place: AdminPlace; className: string }) {
  const { unfinishedCount } = useProductDraft();
  const menus = useDraftMenus();
  const path = useAdminSection();
  // In Products the page itself says so, in words.
  if (place.href === '/admin/pieces' && isHere(place.href, path)) return null;
  const count = place.href === '/admin/pieces' ? unfinishedCount + menus.length : place.unpublished ?? 0;
  if (!count) return null;
  const words = place.href === '/admin/pieces' ? `${count} not finished` : `${count} ${count === 1 ? 'page has' : 'pages have'} changes to publish`;
  return <span className={className} title={words}><span className="sr-only">, {words}</span></span>;
}

export function AdminNav({ places }: { places: AdminPlace[] }) {
  const path = useAdminSection();
  return (
    <nav className={header.nav} aria-label="Admin">
      {places.map((p) => (
        <Link key={p.href} href={p.href} className={header.navLink} aria-current={isHere(p.href, path) ? 'page' : undefined}>
          {p.label}
          {!!p.badge && <span className={header.navBadge} aria-label={p.badgeLabel}>{p.badge}</span>}
          <Unfinished place={p} className={header.unfinished} />
        </Link>
      ))}
    </nav>
  );
}

export default function AdminTabs({ places }: { places: AdminPlace[] }) {
  const path = useAdminSection();
  // Orders matter more than the product list when both can't fit.
  const shown = places.length > TABS && places.some((p) => p.label === 'Orders') ? places.filter((p) => p.label !== 'Products') : places;
  return (
    <nav data-tabs="" className={styles.tabs} aria-label="Admin sections">
      {shown.slice(0, TABS).map((p) => {
        const active = isHere(p.href, path);
        const Icon = ICONS[p.label] ?? House;
        return (
          <Link key={p.href} href={p.href} className={styles.tab} aria-current={active ? 'page' : undefined}>
            <span className={styles.icon}>
              <Icon size={24} weight={active ? 'fill' : 'regular'} aria-hidden="true" />
              {!!p.badge && <span className={styles.badge} aria-label={p.badgeLabel}>{p.badge}</span>}
              <Unfinished place={p} className={styles.unfinished} />
            </span>
            {p.short ?? p.label}
          </Link>
        );
      })}
    </nav>
  );
}
