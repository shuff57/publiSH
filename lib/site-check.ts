import { SHAREABLE_PAGES, getPageInfo, liveDoc, originalDoc, type PageInfo } from '@/lib/site-pages';
import { getPublishedDoc, listCustomPages } from '@/lib/builder/store';
import type { PageDoc, Section } from '@/lib/builder/types';
import { getSiteMenus, type SiteMenus } from '@/lib/site-menus';
import { listRedirects } from '@/lib/redirects';
import { DROP_ONLY_SLUGS, ROUTE_SLUGS, SHOWCASE_ONLY_SLUGS } from '@/lib/page-slugs';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import { siteOrigin } from '@/lib/page-meta';
import { parseDays, parseTimes } from '@/lib/structured-data';
import { pageChecks } from '@/components/site-sections/checks';

export interface SiteCheckPage {
  key: string;
  name: string;
  path: string;
}

export interface SiteFinding {
  priority: 'fix' | 'review';
  title: string;
  detail: string;
  pages: { name: string; href: string }[];
}

interface CheckedPage {
  info: SiteCheckPage & Pick<PageInfo, 'description' | 'shareImage' | 'searchTitle' | 'noindex'>;
  doc: PageDoc;
}

const words = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();

export function editForCheck(page: SiteCheckPage, panel?: 'checks' | 'menus' | 'settings') {
  return { name: page.name, href: `/admin/pages/${encodeURIComponent(page.key)}${panel ? `?panel=${panel}` : ''}` };
}

/** Use the published copy, or a built-in page's original layout. Draft-only pages are not visitor pages. */
export async function siteCheckDoc(db: D1Database, info: PageInfo, now = Date.now()) {
  const published = await getPublishedDoc(db, info.key, now);
  if (published) return liveDoc(db, published, now);
  return info.custom ? null : liveDoc(db, await originalDoc(db, info), now);
}

export function siteCheckEligible(info: PageInfo): boolean {
  return info.custom || (SHAREABLE_PAGES.has(info.key) && (info.key !== 'menus' || !site().noShop));
}

function sectionLinks(sec: Section): string[] {
  const links: string[] = [];
  const read = (value: unknown) => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/\[[^\]\n]+\]\(((?:\/|https?:\/\/)[^\s)]+)\)/g)) links.push(match[1]);
    } else if (value && typeof value === 'object' && 'href' in value && 'label' in value && typeof value.href === 'string') {
      links.push(value.href);
    }
  };
  for (const value of Object.values(sec.content)) {
    if (Array.isArray(value)) {
      for (const item of value) for (const field of Object.values(item)) read(field);
    } else read(value);
  }
  return links;
}

function localPagePath(href: string, origin: string) {
  if (!href.startsWith('/') && !/^https?:\/\//i.test(href)) return null;
  try {
    const dest = new URL(href, origin);
    if (dest.origin !== origin) return null;
    return dest.pathname.replace(/\/$/, '') || '/';
  } catch {
    return null;
  }
}

function checkDestination(path: string, known: ReadonlySet<string>, redirects: ReadonlySet<string>) {
  if (known.has(path) || redirects.has(path) || !/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) return false;
  const slug = path.slice(1);
  return !ROUTE_SLUGS.has(slug) || SHOWCASE_ONLY_SLUGS.has(slug) || (DROP_ONLY_SLUGS.has(slug) && !isDropStore(site()));
}

function hoursByDay(section: Section) {
  const days = new Map<string, string[]>();
  const lines = Array.isArray(section.content.hours) ? section.content.hours : [];
  for (const line of lines) {
    const dayNames = parseDays(words(line.days));
    const times = parseTimes(words(line.time));
    if (!dayNames || !times) return new Map<string, string>();
    for (const day of dayNames) {
      days.set(day, [...(days.get(day) ?? []), ...times.map(({ opens, closes }) => `${opens}–${closes}`)]);
    }
  }
  return new Map([...days].map(([day, hours]) => [day, [...new Set(hours)].sort().join(', ') || 'Closed']));
}

function firstDifference(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) {
  return [...a].find(([day, hours]) => b.has(day) && b.get(day) !== hours)?.[0];
}

function compareBusinessDetails(pages: CheckedPage[]): SiteFinding[] {
  const hoursSections = pages.flatMap(({ info, doc }) => {
    const sections = doc.sections.filter((s) => s.type === 'hours' && !s.hidden);
    // A page with several locations or sets of hours needs context the checker doesn't have.
    if (sections.length !== 1) return [];
    const [section] = sections;
    return [{
      info,
      hours: hoursByDay(section),
      address: normalize(words(section.content.address).replace(/[,\.]/g, ' ')),
      phone: words(section.content.phone).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''),
    }];
  });
  const baseline = hoursSections.find(({ info }) => info.key === 'home') ?? hoursSections[0];
  if (!baseline) return [];
  const results: SiteFinding[] = [];
  for (const entry of hoursSections) {
    if (entry === baseline) continue;
    const day = firstDifference(baseline.hours, entry.hours);
    const difference = [
      ...(day ? [`different opening hours for ${day}`] : []),
      ...(baseline.address && entry.address && baseline.address !== entry.address ? ['different addresses'] : []),
      ...(baseline.phone && entry.phone && baseline.phone !== entry.phone ? ['different phone numbers'] : []),
    ];
    if (difference.length) results.push({
      priority: 'review',
      title: `Business details differ on ${entry.info.name}`,
      detail: `${baseline.info.name} and ${entry.info.name} show ${new Intl.ListFormat('en').format(difference)}. Check that the details agree or clearly identify each location.`,
      pages: [editForCheck(baseline.info), editForCheck(entry.info)],
    });
  }
  return results;
}

function repeatedSearchFields(pages: CheckedPage[]): SiteFinding[] {
  const results: SiteFinding[] = [];
  for (const field of ['searchTitle', 'description'] as const) {
    const values = new Map<string, SiteCheckPage[]>();
    for (const { info } of pages) {
      const value = normalize(info[field]);
      if (value && !info.noindex) values.set(value, [...(values.get(value) ?? []), info]);
    }
    const name = field === 'searchTitle' ? 'search title' : 'search description';
    for (const group of values.values()) {
      if (group.length > 1) results.push({
        priority: 'review',
        title: `Repeated ${name}`,
        detail: `${group.map((page) => page.name).join(', ')} use the same ${name}. Give each page wording that describes its own content.`,
        pages: group.map((page) => editForCheck(page, 'settings')),
      });
    }
  }
  return results;
}

export function findSiteIssues(
  pages: CheckedPage[],
  menus: SiteMenus,
  known: ReadonlySet<string>,
  redirects: ReadonlySet<string>,
  origin: string,
): SiteFinding[] {
  const missingPaths = (links: string[]) => [...new Set(links.flatMap((href) => {
    const path = localPagePath(href, origin);
    return path && checkDestination(path, known, redirects) ? [path] : [];
  }))];

  const results: SiteFinding[] = [];
  const home = pages.find(({ info }) => info.key === 'home')?.info;
  if (home) {
    for (const [name, links] of [['Header', [...menus.header, ...(menus.headerInfo?.fields ?? [])]], ['Footer', menus.footer.items]] as const) {
      for (const path of missingPaths(links.flatMap((link) => link.href ? [link.href] : []))) {
        results.push({
          priority: 'fix',
          title: `${name} has a link to ${path}`,
          detail: 'That page is missing or unpublished. Update the site navigation or publish the destination page.',
          pages: [editForCheck(home, 'menus')],
        });
      }
    }
  }

  for (const { info, doc } of pages) {
    const missing = missingPaths(doc.sections.filter((s) => !s.hidden).flatMap(sectionLinks));
    if (missing.length) results.push({
      priority: 'fix',
      title: `${info.name} links to a missing or unpublished page`,
      detail: `Review the links to ${missing.join(', ')}.`,
      pages: [editForCheck(info)],
    });
    const checks = pageChecks(doc);
    const fixes = checks.filter((check) => check.level === 'fix');
    // One finding for each problem (so each gets its own row and its own link), not one run-on paragraph per page.
    for (const check of fixes) results.push({
      priority: 'fix',
      title: `Fix on ${info.name}`,
      detail: check.text,
      pages: [editForCheck(info, 'checks')],
    });
    for (const check of checks.filter((item) => item.id === 'heading' || item.id.includes(':overlap'))) {
      results.push({ priority: 'review', title: `Review the layout of ${info.name}`, detail: check.text, pages: [editForCheck(info, 'checks')] });
    }
  }
  return [...results, ...compareBusinessDetails(pages), ...repeatedSearchFields(pages)];
}

export async function readSiteCheck(db: D1Database) {
  const now = Date.now();
  const [custom, menus, redirects] = await Promise.all([listCustomPages(db, now), getSiteMenus(db), listRedirects(db)]);
  const keys = [...SHAREABLE_PAGES, ...custom.filter((page) => page.isPublished).map((page) => page.key)];
  const pages: CheckedPage[] = [];
  const unavailable: string[] = [];
  // A site can have up to 30 custom pages. Keep the in-flight D1 reads bounded.
  for (let i = 0; i < keys.length; i += 3) {
    const batch = keys.slice(i, i + 3);
    const loaded = await Promise.allSettled(batch.map(async (key) => {
      const info = await getPageInfo(db, key);
      if (!info || !siteCheckEligible(info)) return null;
      const doc = await siteCheckDoc(db, info, now);
      if (!doc) throw new Error('Published page could not be read');
      return { info, doc };
    }));
    loaded.forEach((result, idx) => {
      if (result.status === 'fulfilled' && result.value) pages.push(result.value);
      else if (result.status === 'rejected') unavailable.push(custom.find((page) => page.key === batch[idx])?.title ?? batch[idx]);
    });
  }
  const navigation = new Set([...pages.map(({ info }) => info.path), ...custom.filter((page) => page.isPublished).map((page) => `/${page.slug}`)]);
  const redirectPaths = new Set(redirects.rows.filter((row) => row.toLive || row.toPath).map((row) => row.from));
  return {
    pages: pages.map(({ info: { key, name, path } }) => ({ key, name, path })),
    findings: findSiteIssues(pages, menus, navigation, redirectPaths, siteOrigin()),
    unavailable,
  };
}
