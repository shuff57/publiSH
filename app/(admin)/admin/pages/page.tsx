import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { getPageState, listCustomPages } from '@/lib/builder/store';
import { getSiteMenus, resetMenusCache } from '@/lib/site-menus';
import { getSiteTheme, PAIRINGS, paletteOf, resetThemeCache, SHAPES } from '@/lib/site-theme';
import { PAGE_INFO, PAGE_KEYS, pageGroups, pageInfo, type PageKey } from '@/components/site-sections/defaults';
import { shopWords } from '@/lib/shop-words';
import { site } from '@/lib/site';
import { ORDER_POLICY_PATHS, hasOrderPolicies } from '@/lib/legal';

/** Shipping and Returns are left out on a site that takes orders by message (lib/legal.ts). */
const shown = (k: PageKey) => hasOrderPolicies() || !ORDER_POLICY_PATHS.includes(PAGE_INFO[k].path);
import NewPageForm from '@/components/admin-ui/NewPageForm';
import { dayOf, readSources, readViews } from '@/lib/page-views';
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

export default async function PagesAdmin() {
  const db = getD1();
  resetMenusCache();
  resetThemeCache();
  const [states, own, menus, theme] = await Promise.all([Promise.all(PAGE_KEYS.map((k) => getPageState(db, k))), listCustomPages(db), getSiteMenus(db), getSiteTheme(db)]);
  const look = theme
    ? `${paletteOf(theme.palette).name}${theme.accent ? ' with your accent' : ''}, ${PAIRINGS.find((f) => f.id === theme.fonts)?.name ?? ''} fonts, ${SHAPES.find((s) => s.id === theme.buttons)?.name.toLowerCase() ?? ''} buttons`
    : 'The original look: Bronze, Classic fonts, square buttons';
  // How many people have looked, and where they came from (lib/page-views.ts). Not on publiSH's own site.
  const views = site().showcase ? null : await readViews(db, 30);
  const sources = views ? await readSources(db, views.perDay[0]?.day ?? dayOf(new Date()), dayOf(new Date())) : null;
  const header = menus.header.map((l) => l.label).filter(Boolean).join(', ');
  return (
    <div className={ui.form}>
      <div>
        <h1 className={ui.title}>Pages</h1>
        <p className={ui.sub}>
          Add, move and resize sections, change words and photos, and publish when it looks right. Every page, the site style and the menus are
          also a click away inside the editor.
        </p>
      </div>
      {views && (
        <section className={ui.section} aria-labelledby="visits-title">
          <h2 id="visits-title" className={ui.sectionTitle}>Visits in the last 30 days</h2>
          <p className={ui.sectionHelp}>
            <strong>{views.total}</strong> page {views.total === 1 ? 'view' : 'views'}. This counts page loads and where they came from only: nothing about who
            looked is kept, and your own editing is not counted. <Link href="/admin/report">See the monthly report</Link>.
          </p>
          {views.pages.length > 0 && <h3 className={ui.label}>Most visited</h3>}
          {views.pages.length > 0 && (
            <ul className={ui.rows} aria-label="Most visited pages">
              {views.pages.map((p) => (
                <li key={p.path} className={ui.row}>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>{p.path === '/' ? 'Home' : p.path}</span>
                    <span className={ui.rowMeta}>{p.views} {p.views === 1 ? 'view' : 'views'}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {sources && (sources.sites.length > 0 || sources.campaigns.length > 0) && <h3 className={ui.label} style={{ marginTop: 12 }}>Where they came from</h3>}
          {sources && (sources.sites.length > 0 || sources.campaigns.length > 0) && (
            <ul className={ui.rows} aria-label="Where visits came from">
              {sources.sites.map((x) => (
                <li key={`s-${x.name}`} className={ui.row}>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>{x.name === 'other' ? 'Other websites' : `From ${x.name}`}</span>
                    <span className={ui.rowMeta}>{x.visits} {x.visits === 1 ? 'visit' : 'visits'}</span>
                  </span>
                </li>
              ))}
              {sources.campaigns.map((c) => (
                <li key={`c-${c.source}-${c.medium}-${c.campaign}`} className={ui.row}>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>Campaign link: {[c.source, c.medium, c.campaign].filter(Boolean).join(' / ')}</span>
                    <span className={ui.rowMeta}>{c.visits} {c.visits === 1 ? 'visit' : 'visits'}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <ul className={ui.rows} aria-label="The whole site">
        <Row href="/admin/pages/home?panel=style" name="Site style" meta={look} />
        <Row href="/admin/pages/home?panel=menus" name="Header and footer menus" meta={header ? `Header: ${header}` : 'The header menu is empty'} />
      </ul>
      {pageGroups(shopWords(site())).map((g) => (
        <section key={g.id} className={ui.section} aria-labelledby={`pg-${g.id}`}>
          <h2 id={`pg-${g.id}`} className={ui.sectionTitle}>{g.title}</h2>
          {g.help && <p className={ui.sectionHelp}>{g.help}</p>}
          <ul className={ui.rows}>
            {PAGE_KEYS.map((k, i) => {
              if (PAGE_INFO[k].group !== g.id || !shown(k)) return null;
              const s = states[i];
              const status = s.draft ? 'unpublished changes' : s.published ? 'published' : 'original layout';
              return <Row key={k} href={`/admin/pages/${k}`} name={pageInfo(k, shopWords(site())).name} meta={`${PAGE_INFO[k].path}, ${status}`} />;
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
