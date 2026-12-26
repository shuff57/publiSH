import Link from 'next/link';
import { teamDraft } from '@/lib/admin-drafts';
import { ArrowLeft, CaretRight, House, Files, Wrench, ListChecks, Palette, List, ChartBar, Phone, Gear, ArrowsSplit, Stack } from '@phosphor-icons/react/dist/ssr';
import { builtInStatus, fixesOn, ownStatus, pageMeta, servedPath, showablePath } from '@/components/site-sections/page-status';
import { contactPathOf } from '@/lib/contact-path';
import { siteOrigin } from '@/lib/page-meta';
import { ownDomainHost, siteDomainUrl } from '@/lib/site-domain';
import { liveUrl } from '@/components/builder/publish-message';
import { factValues, hoursLines } from '@/lib/builder/facts';
import { getD1 } from '@/lib/db';
import { themePalettes, validateTheme } from '@/lib/site-theme';
import { logoIsOld } from '@/lib/builder/logo';
import { previewChanges } from '@/lib/builder/preview-changes';
import { getPageInfo, originalDoc } from '@/lib/site-pages';
import { draftVersions, listPageStatus, listCustomPages } from '@/lib/builder/store';
import { getEditableMenus } from '@/lib/site-menus';
import MenusForm from '@/components/admin-ui/MenusForm';
import { HomeDraftLabel } from '@/components/builder/PageRecovery';
import SetupHint from '@/components/admin-ui/SetupHint';
import PagePicker from '@/components/admin-ui/PagePicker';
import styles from '@/components/admin-ui/Choices.module.css';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { getChecklist } from '@/lib/site-profile-checklist';
import { PAGE_INFO, PAGE_KEYS, pageInfo, type PageKey } from '@/components/site-sections/defaults';
import { productGroup, shopWords } from '@/lib/shop-words';
import DraftIndex from '@/components/admin-ui/DraftIndex';
import { site } from '@/lib/site';
import { ORDER_POLICY_PATHS, hasOrderPolicies } from '@/lib/legal';

/** Shipping and Returns are left out on a site that takes orders by message (lib/legal.ts). */
const shown = (k: PageKey) => hasOrderPolicies() || !ORDER_POLICY_PATHS.includes(PAGE_INFO[k].path);
import NewPageForm from '@/components/admin-ui/NewPageForm';
import SiteFactsCard from '@/components/admin-ui/SiteFactsCard';
import SharedSectionsCard from '@/components/admin-ui/SharedSectionsCard';
import { listShared } from '@/lib/shared-sections';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { getProfile, setupAnswers } from '@/lib/site-profile';
import { factUsage } from '@/lib/site-facts';
import { IMAGE_URL } from '@/lib/catalog-validate';
import RedirectsCard from '@/components/admin-ui/RedirectsCard';
import PostPagesCard from '@/components/admin-ui/PostPagesCard';
import { listRedirects } from '@/lib/redirects';
import { siteLinks } from '@/components/site-sections/links';
import { dayOf, readSources, readViews } from '@/lib/page-views';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Pages' };
export const dynamic = 'force-dynamic';

function Task({ href, title, hint, icon: Icon, main }: { href: string; title: string; hint: string; icon: typeof House; main?: boolean }) {
  return (
    <Link className={styles.card} href={href} data-main={main}>
      <Icon aria-hidden /><span><strong>{title}</strong><small>{hint}</small></span><CaretRight aria-hidden />
    </Link>
  );
}

export default async function PagesAdmin({ searchParams }: { searchParams: Promise<{ view?: string; from?: string }> }) {
  const { view, from } = await searchParams;
  const db = getD1();
  const back = <Link className={ui.back} href="/admin/pages"><ArrowLeft size={14} aria-hidden="true" /> Back to Pages</Link>;
  if (view === 'unfinished') {
    const s = site();
    const group = productGroup(s);
    const section = !s.noShop && (from === 'pieces' || from === 'menus') ? from : 'pages';
    const label = section === 'pieces' ? 'Products' : section === 'menus' ? group.plural : 'Pages';
    return <div className={styles.home}>
      <div className={styles.workTitle}>
        <Link className={styles.unfinished} href={'/admin/' + section}><ArrowLeft size={14} aria-hidden="true" /> Back to {label}</Link>
        <h1>Not finished yet</h1>
      </div>
      <p>Only you see these. Opening one does not publish it.</p>
      <DraftIndex />
    </div>;
  }
  if (view === 'menus') {
    const [menus, own] = await Promise.all([getEditableMenus(db), listCustomPages(db)]);
    const pages = [...siteLinks(site()), ...own.filter(p => p.isPublished).map(p => ({ href: `/${p.slug}`, label: p.title }))];
    return <div className={ui.form}>{back}<MenusForm menus={menus} pages={pages} /></div>;
  }
  if (view === 'choose') {
    const [states, own, profile] = await Promise.all([
      listPageStatus(db),
      listCustomPages(db),
      getProfile(db, url => IMAGE_URL.test(url) && !url.startsWith('https://')),
    ]);
    const currentSite = site();
    const served = { links: siteLinks(currentSite), contactPath: contactPathOf(currentSite) };
    const origin = siteDomainUrl() ?? siteOrigin();
    const host = ownDomainHost(origin);
    const { phone, email, address, hours, facts: extraFacts } = profile.profile;
    const facts = profile.failed ? null : factValues({ name: currentSite.name, phone, email, address, hours: hoursLines(hours) }, extraFacts);
    const describe = async (key: string, title: string, path: string | null, draft: boolean, status: string) => {
      const copies = facts && states.has(key) ? await draftVersions(db, key) : null;
      const fixes = facts && copies ? fixesOn(copies.draft ?? copies.published, facts, SECTION_DEFS) ?? 0 : 0;
      return {
        key, title, draft, path,
        meta: pageMeta(status, path, { host, fixes }),
        address: path && (path === '/' || showablePath(path)) ? liveUrl(origin, path) ?? undefined : undefined,
      };
    };
    const pages = await Promise.all([
      ...own.map(p => describe(p.key, p.title, p.isPublished ? '/' + p.slug : null, p.hasDraft, ownStatus(p))),
      ...PAGE_KEYS.filter(k => k !== 'home' && shown(k)).map(k => {
        const draft = !!states.get(k)?.hasDraft;
        return describe(k, pageInfo(k, shopWords(currentSite)).name, servedPath({ key: k, ...PAGE_INFO[k] }, served), draft, builtInStatus(draft));
      }),
    ]);
    return (
      <div className={styles.home}>
        {back}
        <h1>Which page?</h1>
        <PagePicker pages={pages.sort((a,b) => Number(b.draft) - Number(a.draft))} />
        <NewPageForm />
        <PostPagesCard own={own.filter(p => p.isPublished)} />
      </div>
    );
  }
  if (view === 'tools' || view === 'more' || view === 'links') {
    return (
      <div className={styles.home}>
        {view === 'tools' ? back : <Link href="/admin/pages?view=tools" className={ui.back}><ArrowLeft size={14} aria-hidden="true" /> Site tools</Link>}
        <h1>{view === 'tools' ? 'Site tools' : view === 'links' ? 'Links and sections' : 'More tools'}</h1>
        {view === 'tools' ? <>
          <Task href="/admin/pages/check-site" icon={ListChecks} title="Check site" hint="Review what needs attention across your pages" />
          {!site().showcase && <Task href="/admin/pages?view=facts" icon={Phone} title="Contact details" hint="Phone, email, address and hours" />}
          <Task href="/admin/pages?view=links" icon={List} title="Links and sections" hint="Website links, shared sections and old addresses" />
          <Task href="/admin/pages?view=more" icon={Wrench} title="More tools" hint="Site style, visits and settings" />
        </> : view === 'links' ? <>
          <Task href="/admin/pages?view=menus" icon={List} title="Website links" hint="Choose links for the top and bottom of your site" />
          <Task href="/admin/pages?view=shared" icon={Stack} title="Shared sections" hint="Parts that appear on several pages" />
          <Task href="/admin/pages?view=moved" icon={ArrowsSplit} title="Old addresses" hint="Send visitors to a new page" />
        </> : <>
          <Task href="/admin/pages/home?panel=looks" icon={Palette} title="Site style" hint="Colors, fonts and buttons" />
          {!site().showcase && <Task href="/admin/pages?view=visits" icon={ChartBar} title="Visits" hint="See which pages people read" />}
          <Task href="/admin/settings" icon={Gear} title="Settings" hint="Manage your site and account" />
        </>}
      </div>
    );
  }
  if (!view || !['facts', 'shared', 'moved', 'visits'].includes(view)) {
    const [states, own, answers, shop] = await Promise.all([
      listPageStatus(db), listCustomPages(db),
      getProfile(db, (url) => IMAGE_URL.test(url) && !url.startsWith('https://')),
      getShopStatus(db),
    ]);
    const groupsAnswered = setupAnswers(answers.profile).filter(Boolean).length;
    const preparing = !shop.live || isOpenPreview();
    const openChecklist = preparing && !!answers.submittedAt && !answers.failed;
    const checklist = preparing && !answers.failed ? await getChecklist(db, answers).catch(() => []) : [];
    const tasksDone = checklist.filter(step => step.done).length;
    const nextIndex = checklist.findIndex(step => !step.done);
    const nextTask = checklist[nextIndex];
    const homeDraft = states.get('home')?.hasDraft;
    let draftHint = teamDraft;
    if (homeDraft) {
      const { draft, published } = await draftVersions(db, 'home');
      if (draft) {
        const info = published ? null : await getPageInfo(db, 'home');
        const before = published ?? (info && await originalDoc(db, info));
        const changes = previewChanges(draft, before, SECTION_DEFS);
        if (draft.look) {
          const style = validateTheme(draft.look);
          const name = style.ok ? themePalettes(style.value)[0].name : 'Site';
          draftHint += ' · ' + name + ' style not applied yet';
        }
        if (draft.logo !== undefined && !logoIsOld(draft, (await getEditableMenus(db)).headerInfo?.logo ?? null)) draftHint += draft.logo ? ' · New logo not on your site yet' : ' · Logo taken away, not on your site yet';
        if (changes.length) draftHint += ' · ' + changes[0] + (changes.length > 1 ? ' and ' + (changes.length - 1) + ' more' : '');
      }
    }
    const otherDrafts = [...states].filter(([key, state]) => key !== 'home' && state.hasDraft)
      .map(([key]) => own.find(p => p.key === key)?.title ?? (PAGE_KEYS.includes(key as PageKey) ? pageInfo(key as PageKey, shopWords(site())).name : 'Custom page'));
    const draftCount = otherDrafts.length + Number(!!homeDraft);
    const needsSetup = !answers.submittedAt && !answers.failed;
    const setup = (
      <Link href={openChecklist ? '/admin/get-started#checklist' : '/admin/get-started'}
        className={styles.startGuide} data-main={preparing && needsSetup && !draftCount}>
        <ListChecks aria-hidden />
        {needsSetup ? <SetupHint siteName={site().name} preparing={preparing} taskCount={checklist.length} tasksDone={tasksDone} groupsAnswered={groupsAnswered} />
          : openChecklist ? <span>
              <small>Get ready to launch · Team notified</small>
              <strong>{nextTask?.title ?? 'View launch checklist'}</strong>
              {checklist.length > 0 && <small>{tasksDone} of {checklist.length} done{nextTask && ' · Launch task ' + (nextIndex + 1) + ' of ' + checklist.length}</small>}
            </span>
          : <span><strong>{answers.failed ? 'Open setup' : 'Review setup'}</strong></span>}
        <CaretRight aria-hidden />
      </Link>
    );
    return (
      <div className={styles.home}>
        <div className={styles.workHeading}><h1>Pages</h1><DraftIndex from="pages" setupSections={needsSetup ? groupsAnswered : 0} /></div>
        {preparing && setup}
        <section className={styles.homeEditors} aria-labelledby="edit-pages">
          <h2 id="edit-pages">Edit your pages</h2>
          <Link href="/admin/pages/home" className={styles.card} data-main={!!homeDraft || ((!needsSetup || !preparing) && !otherDrafts.length)}>
            <House aria-hidden /><span><HomeDraftLabel>
              <strong>{homeDraft ? 'Resume home page' : 'Edit home page'}</strong>
              <small>{homeDraft ? draftHint : 'Choose a part, or edit on the page'}</small>
            </HomeDraftLabel></span><CaretRight aria-hidden />
          </Link>
          <Task href="/admin/pages?view=choose" icon={Files} title="Edit another page" main={!homeDraft && !!otherDrafts.length} hint={otherDrafts.length ? 'Drafts · ' + otherDrafts.slice(0, 2).join(', ') + (otherDrafts.length > 2 ? ' and more' : '') : 'Find a page or make a new one'} />
        </section>
        {!preparing && setup}
        <Task href="/admin/pages?view=tools" icon={Wrench} title="Site tools" hint="Style, navigation and checks" />
      </div>
    );
  }
  if (view === 'shared') {
    const shared = await listShared(db).catch(() => ({ ready: false, items: [] }));
    return <div className={ui.form}>{back}{shared.ready ? (
        <SharedSectionsCard
          items={shared.items.map((i) => ({ id: i.id, name: i.name, kind: SECTION_DEFS[i.type]?.label ?? i.type, hasDraft: i.hasDraft, live: i.usage.live, draft: i.usage.draft }))}
        />
    ) : <p>Shared sections are unavailable right now.</p>}</div>;
  }
  if (view === 'facts' && !site().showcase) {
    const [answers, usedIn] = await Promise.all([getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://')), factUsage(db)]);
    const p = answers.profile;
    return <div className={ui.form}>{back}{answers.failed ? <p>Reload this page to try loading your details again.</p> :
      <SiteFactsCard name={site().name} initial={{ phone: p.phone, email: p.email, address: p.address, hours: p.hours, facts: p.facts }} usedIn={usedIn} />}</div>;
  }
  if (view === 'moved') {
    const [own, moved] = await Promise.all([listCustomPages(db), listRedirects(db)]);
    const targets = [...siteLinks(site()), ...own.filter(p => p.isPublished).map(p => ({ href: `/${p.slug}`, label: p.title }))];
    return <div className={ui.form}>{back}<RedirectsCard rows={moved.rows} targets={targets} ready={moved.ready} /></div>;
  }
  const views = site().showcase || view !== 'visits' ? null : await readViews(db, 30);
  const sources = views ? await readSources(db, views.perDay[0]?.day ?? dayOf(new Date()), dayOf(new Date())) : null;
  return (
    <div className={ui.form}>
      {back}
      {!views && <p>Visits are unavailable right now.</p>}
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
    </div>
  );
}
