import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { getPageState, listCustomPages } from '@/lib/builder/store';
import { getSiteMenus, resetMenusCache } from '@/lib/site-menus';
import { getSiteTheme, PAIRINGS, paletteOf, resetThemeCache, SHAPES } from '@/lib/site-theme';
import { PAGE_INFO, PAGE_KEYS } from '@/components/site-sections/defaults';
import { SITE_LINKS } from '@/components/site-sections/links';
import NewPageForm from '@/components/admin-ui/NewPageForm';
import MenusForm from '@/components/admin-ui/MenusForm';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Pages' };
export const dynamic = 'force-dynamic';

function Row({ href, name, meta }: { href: string; name: string; meta: string }) {
  return (
    <li className={ui.row}>
      <Link href={href} className={ui.rowLink}>
        <span className={ui.rowText}>
          <span className={ui.rowName}>{name}</span>
          <span className={ui.rowMeta}>{meta}</span>
        </span>
      </Link>
      <CaretRight size={16} aria-hidden="true" />
    </li>
  );
}

const GROUPS = [
  { id: 'pages', title: 'Shop pages', help: '' },
  { id: 'layouts', title: 'Layouts', help: 'One layout for every piece, and one for every past menu. Each piece and menu fills it with its own photos and words.' },
  { id: 'shopping', title: 'Cart, checkout and account', help: 'The cart, the payment form and the sign-in forms stay as they are; add your own sections above or below them.' },
  { id: 'policies', title: 'Policies', help: 'The policy wording stays as written, because it has to match the law; add your own sections above or below it.' },
] as const;

export default async function PagesAdmin() {
  const db = getD1();
  resetMenusCache();
  resetThemeCache();
  const [states, own, menus, theme] = await Promise.all([Promise.all(PAGE_KEYS.map((k) => getPageState(db, k))), listCustomPages(db), getSiteMenus(db), getSiteTheme(db)]);
  const look = theme
    ? `${paletteOf(theme.palette).name}${theme.accent ? ' with your accent' : ''}, ${PAIRINGS.find((f) => f.id === theme.fonts)?.name ?? ''} fonts, ${SHAPES.find((s) => s.id === theme.buttons)?.name.toLowerCase() ?? ''} buttons`
    : 'The original look: Bronze, Classic fonts, square buttons';
  const ownLinks = own.filter((p) => p.isPublished).map((p) => ({ href: `/${p.slug}`, label: p.title }));
  return (
    <div className={ui.form}>
      <div>
        <h1 className={ui.title}>Pages</h1>
        <p className={ui.sub}>Add, move and resize sections, change words and photos, and publish when it looks right.</p>
      </div>
      <ul className={ui.rows} aria-label="Site style">
        <Row href="/admin/pages/style" name="Site style" meta={look} />
      </ul>
      <MenusForm menus={menus} pages={[...SITE_LINKS, ...ownLinks]} />
      {GROUPS.map((g) => (
        <section key={g.id} className={ui.section} aria-labelledby={`pg-${g.id}`}>
          <h2 id={`pg-${g.id}`} className={ui.sectionTitle}>{g.title}</h2>
          {g.help && <p className={ui.sectionHelp}>{g.help}</p>}
          <ul className={ui.rows}>
            {PAGE_KEYS.map((k, i) => {
              if (PAGE_INFO[k].group !== g.id) return null;
              const s = states[i];
              const status = s.draft ? 'unpublished changes' : s.published ? 'published' : 'original layout';
              return <Row key={k} href={`/admin/pages/${k}`} name={PAGE_INFO[k].name} meta={`${PAGE_INFO[k].path}, ${status}`} />;
            })}
          </ul>
        </section>
      ))}

      <section className={ui.section} aria-labelledby="own-title">
        <h2 id="own-title" className={ui.sectionTitle}>Your own pages</h2>
        {own.length === 0 ? (
          <p className={ui.sectionHelp}>For anything that needs a page of its own: questions, a gift guide, care instructions, events.</p>
        ) : (
          <ul className={ui.rows}>
            {own.map((p) => (
              <Row
                key={p.key}
                href={`/admin/pages/${p.key}`}
                name={p.title}
                meta={`/${p.slug}, ${!p.isPublished ? 'not on the site yet' : p.hasDraft ? 'unpublished changes' : 'published'}`}
              />
            ))}
          </ul>
        )}
        <NewPageForm />
      </section>

      <p className={ui.help}>Pieces, menus and prices are still edited in Pieces and Menus; the pages show them.</p>
    </div>
  );
}
