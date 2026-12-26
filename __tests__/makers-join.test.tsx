// The invitation to makers (app/makers/join) and the top menu's Makers link (lib/makers-menu.ts), owner decisions of
// 2026-12-12: the page is public, in the gate and the sitemap, and leads to the free card and the invite-only intake;
// the empty directory points to it; the menu shows "Makers" only once 3 makers are listed, and hides it whenever the
// count can't be read. Made-up makers only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let current: DatabaseSync;
let broken = false;
vi.mock('@/lib/db', async (orig) => ({
  ...(await orig<typeof import('@/lib/db')>()),
  getD1: () =>
    broken
      ? ({
          prepare: () => {
            throw new Error('D1_ERROR: the database is unavailable');
          },
        } as unknown as D1Database)
      : d1(current),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseSitemap } = await import('@/lib/showcase');
const menu = await import('@/lib/makers-menu');
const { default: MakersJoinPage, generateMetadata: joinMetadata } = await import('@/app/makers/join/page');
const { default: MakersPage } = await import('@/app/makers/page');
const { default: CraftPage } = await import('@/app/makers/[craft]/page');
const { default: MakersAboutPage } = await import('@/app/makers/about/page');
const { default: CardSignInPage } = await import('@/app/makers/signin/page');
const { default: JoinPage } = await import('@/app/join/page');

const ORIGIN = 'https://publish.lefthanddev.com';

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}

/** `listed` listed makers, alternating hosted shops and free cards, plus one pending and one hidden that never count. */
function seed(listed: number) {
  for (let i = 0; i < listed; i++) {
    const kind = i % 2 ? 'card' : 'hosted';
    current.exec(
      `INSERT INTO makers (slug, kind, site_key, owner_email, name, craft, shop_url, status, approved_at)
       VALUES ('test-maker-${i}', '${kind}', ${kind === 'hosted' ? `'testmaker${i}'` : 'NULL'}, ${kind === 'card' ? `'maker${i}@example.test'` : 'NULL'},
               'Test Maker ${i}', 'wood', 'https://maker${i}.example.test', 'listed', '2026-12-12T00:00:00Z')`
    );
  }
  current.exec(`
    INSERT INTO makers (slug, kind, site_key, name, craft, shop_url, status) VALUES ('test-pending', 'hosted', 'testpending', 'Pending', 'wood', 'https://p.example.test', 'pending');
    INSERT INTO makers (slug, kind, site_key, name, craft, shop_url, status, hidden_by) VALUES ('test-hidden', 'hosted', 'testhidden', 'Hidden', 'wood', 'https://h.example.test', 'hidden', 'owner');
  `);
}

const html = async (el: Promise<unknown> | unknown) => renderToStaticMarkup((await el) as ReactElement);
/** The top menu only: the pages' own links to /makers (eyebrows, back links) don't count. */
const mainNav = (page: string) => page.match(/<nav aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
const is404 = (e: unknown) => String((e as { digest?: string })?.digest ?? '').includes('404');

beforeEach(() => {
  current = migrated();
  broken = false;
  menu.resetMakersMenuCache();
  setSiteKey('showcase');
});
afterEach(() => {
  setSiteKey(undefined);
  vi.restoreAllMocks();
});

describe('/makers/join', () => {
  it('shows how to list a hosted site or start a free card without hosting', async () => {
    const page = await html(MakersJoinPage());
    expect(page).toContain('<h1');
    expect(page).toContain('Show your work without giving it away');
    expect(page).toMatch(/<a href="\/makers\/new" class="btn">Get your free card<\/a>/);
    expect(page).toContain('href="#hosted">List your publiSH site');
    expect(page).toContain('id="hosted"');
    expect(page).toContain('href="/login">Sign in to publiSH');
    expect(page).toContain('Admin → Settings → Makers market');
    expect(page).toContain('href="/join"');
    expect(page).toContain('move your whole shop to publiSH');
    expect(page).toContain('href="/start"');
    expect(page).toContain('ask for an invite');
    // Why, in the owner's four points; robots.txt said plainly to be a request.
    for (const t of ['Your work is not training data', 'You keep your customers', 'No commission', 'A real person approves every maker']) expect(page).toContain(t);
    // The directory takes nothing (owner, 2026-12-20); a publiSH Shop plan has its own share of sales, so never "we".
    expect(page).toContain('A card is free, and the directory takes nothing from your sales.');
    expect(page).not.toMatch(/we take (nothing from your sales|no commission|no cut)/i);
    // ...and only for these makers pages (2026-12-13: other sites can switch it off), turned away at the edge too.
    expect(page).toContain('On these makers pages we also ask AI training crawlers to stay away in our robots.txt, and turn away the ones that say who they are. That is a request, and a scraper that hides what it is can still get through');
    // How a card works: no password, up to 8 pieces, the Etsy file, and no promised time.
    expect(page).toContain('no password');
    expect(page).toContain('up to 8 pieces');
    expect(page).toContain('Etsy listings file');
    expect(page).toContain('We look at every card by hand');
    expect(page).not.toMatch(/within|days|hours/i);
    // Once listed.
    expect(page).toContain('The collab board');
    expect(page).toContain('“Made together” credits');
    expect(page).toContain('href="/makers/about"');
    // Quiet copy: no exclamation marks or dashes used as punctuation.
    const text = page.replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/[!—–]/);
  });

  it('has a title and description for search and sharing, with its own canonical address', () => {
    const meta = joinMetadata();
    expect(meta.title).toBe('Join the Makers Market');
    expect(String(meta.description).length).toBeGreaterThan(60);
    expect(String(meta.description).length).toBeLessThanOrEqual(160);
    expect(meta.alternates?.canonical).toBe(`${ORIGIN}/makers/join`);
    expect(meta.openGraph).toMatchObject({ title: 'Join the Makers Market | publiSH', url: `${ORIGIN}/makers/join` });
  });

  it('is in the showcase gate and the sitemap', () => {
    expect(showcaseAllows('/makers/join')).toBe(true);
    expect(showcaseAllows('/makers/join/')).toBe(true);
    expect(showcaseAllows('/makers/join/x')).toBe(false);
    expect(showcaseSitemap([])).toContain(`<loc>${ORIGIN}/makers/join</loc>`);
  });

  it('is publiSH’s only: a 404 on a hosted site', async () => {
    setSiteKey('testcandles');
    expect(joinMetadata()).toEqual({});
    expect(is404(await MakersJoinPage().then(() => null, (e) => e))).toBe(true);
  });

  it('the empty directory asks makers in; a craft page keeps its own note', async () => {
    const list = await html(MakersPage());
    expect(list).toContain('No makers listed yet. Are you a maker?');
    expect(list).toMatch(/<a href="\/makers\/join">List your work<\/a>/);
    const craft = await html(CraftPage({ params: Promise.resolve({ craft: 'wood' }) }));
    expect(craft).toContain('No woodworkers are listed yet.');
    expect(craft).not.toContain('href="/makers/join"');
  });

  it('keeps the invitation visible once makers are listed', async () => {
    seed(2);
    expect(await html(MakersPage())).toMatch(/<a href="\/makers\/join">List your work<\/a>/);
  });

  it('/makers/about links to it', async () => {
    expect(await html(MakersAboutPage())).toMatch(/<a href="\/makers\/join">See how a free card works<\/a>/);
  });
});

describe('the top menu’s Makers link', () => {
  it('2 listed (a hosted shop and a card; pending and hidden ones don’t count): no link', async () => {
    seed(2);
    for (const page of [MakersJoinPage(), MakersAboutPage(), CardSignInPage({}), JoinPage()]) expect(mainNav(await html(page))).not.toContain('href="/makers"');
  });

  it('3 listed: the link shows on every publiSH page, marked current on the directory’s', async () => {
    seed(3);
    const about = mainNav(await html(MakersAboutPage()));
    expect(about).toMatch(/<a href="\/makers" aria-current="page"[^>]*>Makers<\/a>/);
    const join = mainNav(await html(JoinPage()));
    expect(join).toMatch(/<a href="\/makers"[^>]*>Makers<\/a>/);
    expect(join).not.toMatch(/href="\/makers" aria-current/);
    // After Pricing and before Log in; "Start your site" stays the header's last link (skip-link.test.tsx).
    expect(about.indexOf('>Pricing<')).toBeLessThan(about.indexOf('>Makers<'));
    expect(about.indexOf('>Makers<')).toBeLessThan(about.indexOf('>Log in<'));
  });

  it('a D1 error: no link, and the page still renders', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    seed(3);
    broken = true;
    const page = await html(MakersAboutPage());
    expect(page).toContain('How the makers market works');
    expect(mainNav(page)).not.toContain('href="/makers"');
    expect(mainNav(page)).toContain('>Pricing<');
  });

  it('no makers table at all: no link', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    current = openMemoryDb();
    expect(await menu.makersMenuShown(d1(current))).toBe(false);
  });

  it('is read once a minute per Worker, not on every view', async () => {
    seed(2);
    const db = d1(current);
    const prepare = vi.spyOn(db, 'prepare');
    const t = 1_000_000;
    expect(await menu.makersMenuShown(db, t)).toBe(false);
    current.exec(`UPDATE makers SET status = 'listed', approved_at = '2026-12-12T00:00:00Z' WHERE slug = 'test-pending'`);
    expect(await menu.makersMenuShown(db, t + 30_000)).toBe(false);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(await menu.makersMenuShown(db, t + 61_000)).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(2);
  });
});
