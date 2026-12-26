// Exact style options (lib/site-theme.ts): the owner's own colour codes by day and night, a corner size in px, an
// offset-shadow button, and a Light / Dark switch for visitors. Everything stays readable and only checked values
// reach the CSS.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { contrast } from '@/lib/color';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const theme = await import('@/lib/site-theme');
const api = await import('@/app/api/admin/site-theme/route');
const { THEME_MODE_JS, THEME_MODE_KEY, currentMode, flipMode } = await import('@/lib/theme-mode');
const { default: Header } = await import('@/components/Header');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');
const header = (props: { themeToggle?: boolean }) =>
  renderToStaticMarkup(
    <SiteProvider site={publicSite()}>
      <CartProvider>
        <Header nav={[{ label: 'Home', href: '/' }]} {...props} />
      </CartProvider>
    </SiteProvider>
  );

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  theme.resetThemeCache();
});

const PAPER = { bg: '#F4F4F1', text: '#1C1F24', accent: '#4E2A84', surface: '#FBFBF9' };
const INK = { bg: '#1B1E23', text: '#E8EAEE', accent: '#B48EF0', surface: '#272B32' };
const custom = (over: Record<string, unknown> = {}) => ({ palette: 'custom', accent: null, fonts: 'lhd', buttons: 'square', colors: { light: PAPER, dark: INK }, ...over });
const valid = (raw: unknown) => {
  const v = theme.validateTheme(raw);
  if (!v.ok) throw new Error(v.error);
  return v.value;
};
const varsOf = (css: string) => Object.fromEntries([...css.matchAll(/(--[\w-]+|color-scheme):([^;}]+)/g)].map((m) => [m[1], m[2]]));

describe('your own colours', () => {
  it('keeps the exact codes and works out every other shade readable (AA), by day and by night', () => {
    const t = valid(custom());
    const [day, night] = theme.themePalettes(t);
    for (const [p, set] of [[day, PAPER], [night, INK]] as const) {
      expect([p.bg, p.text, p.accent, p.raised]).toEqual([set.bg, set.text, set.accent, set.surface]);
      for (const bg of [p.bg, p.bg2, p.raised]) {
        for (const fg of [p.text, p.strong, p.muted, p.subtle, p.error, p.warn, p.accentHover]) expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(p.btnText, p.accent)).toBeGreaterThanOrEqual(4.5);
    }
    expect(day.scheme).toBe('light');
    expect(night.scheme).toBe('dark');
  });

  it('stays readable whatever readable colours are typed', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const hex = () => `#${Array.from({ length: 3 }, () => Math.floor(rnd() * 256).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const p = theme.derivePalette({ bg: hex(), text: hex(), accent: hex() }, 'x', 'x');
      if (typeof p === 'string') continue;
      checked++;
      for (const bg of [p.bg, p.bg2, p.raised]) for (const fg of [p.text, p.muted, p.subtle, p.accentHover]) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.btnText, p.accent)).toBeGreaterThanOrEqual(4.5);
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('says plainly when the colours given can’t be read, and offers a nearby accent', () => {
    expect(theme.validateTheme(custom({ colors: { light: { ...PAPER, text: '#DDDDDD' } } }))).toMatchObject({ ok: false, error: expect.stringMatching(/text color #DDDDDD is too hard to read/) });
    expect(theme.validateTheme(custom({ colors: { light: { ...PAPER, accent: '#F4F0E0' } } }))).toMatchObject({ ok: false, error: expect.stringMatching(/accent #F4F0E0 would make buttons or links hard to read.*#[0-9A-F]{6} is close and passes/) });
    expect(theme.validateTheme(custom({ colors: { light: PAPER, dark: { ...INK, text: '#333333' } } }))).toMatchObject({ ok: false, error: expect.stringMatching(/^Night colors:/) });
    expect(theme.validateTheme(custom({ colors: {} }))).toMatchObject({ ok: false });
    expect(theme.validateTheme(custom({ colors: { light: { bg: '#FFFFFF', text: '#000000' } } }))).toMatchObject({ ok: false, error: expect.stringMatching(/Add a page, a text and an accent/) });
  });

  it('only colour codes reach the CSS', () => {
    for (const bad of ['red', '#FFF', '#FFFFFF;}body{display:none', 'url(x)', '#GGGGGG']) {
      expect(theme.validateTheme(custom({ colors: { light: { ...PAPER, bg: bad } } })).ok, bad).toBe(false);
      expect(theme.validateTheme(custom({ colors: { light: { ...PAPER, surface: bad } } })).ok, bad).toBe(false);
    }
    // Unknown keys in a colour set are dropped.
    const t = valid(custom({ colors: { light: { ...PAPER, evil: '}*{x:y' } } }));
    expect(JSON.stringify(t)).not.toContain('evil');
  });

  it('the CSS has the exact colours, the night ones when the device asks for dark', () => {
    const css = theme.themeCss(valid(custom()));
    const [d, n] = css.split('@media (prefers-color-scheme: dark)');
    expect(varsOf(d)).toMatchObject({ '--bg': PAPER.bg, '--text': PAPER.text, '--accent': PAPER.accent, '--bg-raised': PAPER.surface, 'color-scheme': 'light' });
    expect(varsOf(n)).toMatchObject({ '--bg': INK.bg, '--text': INK.text, '--accent': INK.accent, 'color-scheme': 'dark' });
    // Without night colours: one rule, no media query.
    expect(theme.themeCss(valid(custom({ colors: { light: PAPER } })))).not.toContain('@media');
  });
});

describe('corners and buttons', () => {
  it('an exact corner size replaces the shape’s, for buttons and boxes', () => {
    expect(varsOf(theme.themeCss(valid(custom({ radius: 3 }))))).toMatchObject({ '--radius-btn': '3px', '--radius-box': '3px' });
    expect(varsOf(theme.themeCss(valid(custom({ buttons: 'pill' }))))).toMatchObject({ '--radius-btn': '999px' });
    for (const bad of [-1, 41, 2.5, '3', '3px;}x{']) expect(theme.validateTheme(custom({ radius: bad })).ok, String(bad)).toBe(false);
  });

  it('offset buttons: text-coloured, a hard accent shadow, readable words', () => {
    const t = valid(custom({ buttonStyle: 'offset' }));
    const v = varsOf(theme.themeCss(t).split('@media')[0]);
    expect(v).toMatchObject({ '--btn-bg': expect.any(String), '--btn-shadow': `4px 4px 0 ${PAPER.accent}`, '--btn-shadow-hover': `6px 6px 0 ${PAPER.accent}`, '--btn-lift': 'translate(-2px, -2px)' });
    expect(contrast(v['--btn-text'], v['--btn-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v['--btn-text'], v['--btn-hover'])).toBeGreaterThanOrEqual(4.5);
    // Filled (the default) has no shadow at all, and is not stored.
    expect(theme.themeCss(valid(custom({ buttonStyle: 'solid' })))).not.toContain('--btn-shadow');
    expect(valid(custom({ buttonStyle: 'solid' }))).not.toHaveProperty('buttonStyle');
    expect(theme.validateTheme(custom({ buttonStyle: 'glow' })).ok).toBe(false);
  });

  it('works on the named palettes too', () => {
    const v = varsOf(theme.themeCss(valid({ palette: 'ivory', accent: null, fonts: 'classic', buttons: 'soft', radius: 12, buttonStyle: 'offset' })));
    expect(v).toMatchObject({ '--radius-btn': '12px', '--btn-shadow': expect.stringMatching(/^4px 4px 0 #/) });
  });

  it('globals.css draws the shadow and lift from those variables, and stills them for reduced motion', () => {
    const g = readFileSync('app/globals.css', 'utf8');
    expect(g).toMatch(/\.btn \{[^}]*box-shadow: var\(--btn-shadow, none\)/);
    expect(g).toMatch(/\.btn:hover \{[^}]*transform: var\(--btn-lift, none\)/);
    expect(g).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.btn, \.btn:hover, \.btn:active \{ transform: none/);
  });
});

describe('the visitor’s Light / Dark switch', () => {
  it('is kept only for colours that have a night mode', () => {
    expect(valid(custom({ toggle: true })).toggle).toBe(true);
    expect(valid(custom({ toggle: true, colors: { light: PAPER } }))).not.toHaveProperty('toggle');
    expect(valid({ palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'square', toggle: true }).toggle).toBe(true);
    expect(valid({ palette: 'ivory', accent: null, fonts: 'classic', buttons: 'soft', toggle: true })).not.toHaveProperty('toggle');
    expect(theme.validateTheme(custom({ toggle: 'yes' })).ok).toBe(false);
  });

  it('the visitor’s choice wins over the device, both ways', () => {
    const css = theme.themeCss(valid(custom({ toggle: true })));
    expect(css).toContain('@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){');
    expect(css).toContain(':root[data-theme="dark"]{');
    expect(varsOf(css.split(':root[data-theme="dark"]')[1])).toMatchObject({ '--bg': INK.bg });
    // Without the switch, the device alone decides.
    expect(theme.themeCss(valid(custom()))).not.toContain('data-theme');
  });

  it('the early script is fixed text that only sets light or dark', () => {
    expect(THEME_MODE_JS).toContain(JSON.stringify(THEME_MODE_KEY));
    expect(THEME_MODE_JS).toMatch(/m==="light"\|\|m==="dark"/);
    expect(THEME_MODE_JS).not.toMatch(/innerHTML|eval|<\//);
    const store = new Map<string, string>([[THEME_MODE_KEY, 'dark']]);
    const doc = { documentElement: { dataset: {} as Record<string, string> } };
    const localStorage = { getItem: (k: string) => store.get(k) ?? null };
    new Function('document', 'localStorage', THEME_MODE_JS)(doc, localStorage);
    expect(doc.documentElement.dataset.theme).toBe('dark');
    store.set(THEME_MODE_KEY, '"><script>');
    const doc2 = { documentElement: { dataset: {} as Record<string, string> } };
    new Function('document', 'localStorage', THEME_MODE_JS)(doc2, localStorage);
    expect(doc2.documentElement.dataset.theme).toBeUndefined();
  });

  it('flips to the other mode and keeps the choice; blocked storage still flips', () => {
    const store = new Map<string, string>();
    const doc = { documentElement: { dataset: {} as Record<string, string> } } as unknown as Document;
    const win = { matchMedia: () => ({ matches: true }), localStorage: { setItem: (k: string, v: string) => store.set(k, v) } } as unknown as Window;
    expect(currentMode(doc, win)).toBe('dark');
    expect(flipMode(doc, win)).toBe('light');
    expect(store.get(THEME_MODE_KEY)).toBe('light');
    expect(flipMode(doc, win)).toBe('dark');
    const blocked = { matchMedia: () => ({ matches: false }), localStorage: { setItem: () => { throw new Error('blocked'); } } } as unknown as Window;
    expect(flipMode(doc, blocked)).toBe('light');
  });

  it('the header shows the switch only when it is on, with both words (CSS shows the one to switch to)', () => {
    expect(header({})).not.toContain('data-part="theme-toggle"');
    const html = header({ themeToggle: true });
    expect(html).toContain('data-part="theme-toggle"');
    expect(html).toMatch(/>Dark<\/span>.*>Light<\/span>/);
  });
});

describe('telling a change from no change (the editor drops a look that is the same as the live one)', () => {
  it('every option counts, each as checked', () => {
    const live = valid(custom({ radius: 3, buttonStyle: 'offset', toggle: true }));
    expect(theme.sameLook(live, { ...live })).toBe(true);
    // The same look written another way (lower-case codes, solid spelled out, keys in another order) is the same.
    const respelled = { toggle: true, buttonStyle: 'offset', radius: 3, ...custom({ colors: { light: { ...PAPER, bg: PAPER.bg.toLowerCase() }, dark: INK } }) };
    expect(theme.sameLook(live, respelled as never)).toBe(true);
    for (const change of [{ radius: 4 }, { radius: undefined }, { buttonStyle: undefined }, { toggle: undefined }, { colors: { light: { ...PAPER, accent: '#2A1F5C' }, dark: INK } }, { colors: { light: PAPER } }, { fonts: 'modern' }, { buttons: 'pill' }])
      expect(theme.sameLook(live, { ...live, ...change } as never), JSON.stringify(change)).toBe(false);
    // The PageEditor uses it.
    expect(readFileSync('components/site-sections/PageEditor.tsx', 'utf8')).toContain('const sameTheme = sameLook;');
  });
});

describe('saved and read back', () => {
  it('the Site style API keeps every option, and the original look stays for a row it can’t read', async () => {
    const put = (body: unknown) => api.PUT(new Request('http://localhost/api/admin/site-theme', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }));
    const t = custom({ radius: 3, buttonStyle: 'offset', toggle: true });
    expect((await put({ theme: t })).status).toBe(200);
    expect(await theme.getSiteTheme(d1(sqlite))).toEqual(valid(t));
    expect((await put({ theme: custom({ radius: 99 }) })).status).toBe(400);
    sqlite.exec(`UPDATE site_theme SET data = '{"palette":"custom","fonts":"lhd","buttons":"square","colors":{"light":{"bg":"#FFFFFF","text":"#FEFEFE","accent":"#000000"}}}'`);
    theme.resetThemeCache();
    expect(await theme.getSiteTheme(d1(sqlite))).toBeNull();
  });
});
