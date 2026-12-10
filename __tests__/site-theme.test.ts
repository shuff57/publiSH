// Site style (Admin → Pages → Site style): every palette and accepted accent stays readable, only
// fixed choices reach the CSS, and the admin API saves and resets it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { contrast } from '@/lib/color';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const theme = await import('@/lib/site-theme');
const api = await import('@/app/api/admin/site-theme/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  theme.resetThemeCache();
});

describe('palettes', () => {
  it('every text colour, link colour and button reaches WCAG AA (4.5:1) on every background', () => {
    for (const p of theme.PALETTES) {
      for (const fg of [p.text, p.strong, p.muted, p.subtle, p.error, p.warn, p.accentHover])
        for (const bg of [p.bg, p.bg2, p.raised]) expect(contrast(fg, bg), `${p.id} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.btnText, p.accent), `${p.id} button`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.btnText, p.accentHover), `${p.id} button hover`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('Bronze is exactly the original look in globals.css', () => {
    const b = theme.paletteOf('bronze');
    for (const file of ['app/globals.css']) {
      const css = readFileSync(file, 'utf8');
      for (const [k, v] of [['--bg', b.bg], ['--text', b.text], ['--text-muted', b.muted], ['--accent', b.accent], ['--accent-hover', b.accentHover], ['--border-strong', b.borderStrong]])
        expect(css, `${file} ${k}`).toMatch(new RegExp(`${k}: ${v};`, 'i'));
    }
  });
});

describe('the admin', () => {
  // One admin look for every site (decided 2026-12-06): publiSH's own, scoped to the admin shell.
  it('wears publiSH’s look, light or dark with the device, whatever the site’s style', () => {
    const layout = readFileSync('app/(admin)/admin/layout.tsx', 'utf8');
    expect(layout).toMatch(/themeCss\(ADMIN_THEME, `\.\$\{styles\.shell\}`\)/);
    expect(theme.ADMIN_THEME.palette).toBe('lhd');
    const css = theme.themeCss(theme.ADMIN_THEME, '.shell');
    expect(css.startsWith('.shell{')).toBe(true);
    expect(css).toContain('@media (prefers-color-scheme: dark){.shell{');
    expect(css).not.toContain(':root');
  });

  it('keeps no colour of one site in its styles', () => {
    for (const file of ['app/(admin)/admin/admin-layout.module.css', 'app/(admin)/admin/admin-ui.module.css', 'components/builder/Editor.module.css', 'components/builder/Canvas.module.css', 'components/builder/Editable.module.css']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/#0D0C0B|#A9744A|#BD8A5F|169, 116, 74|189, 138, 95/i);
    }
  });
});

describe('your own accent', () => {
  it('a readable accent is used with a link shade and button text that both pass', () => {
    for (const p of theme.PALETTES) {
      for (const hex of ['#A9744A', '#2E6B4F', '#D4A017', '#8E2C48', '#4F6DDB', '#FFFFFF', '#000000']) {
        const a = theme.accentColors(p, hex);
        const s = theme.suggestAccent(p, hex);
        if (a) {
          expect(contrast(a.accentHover, p.bg)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(a.accentHover, p.bg2)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(a.btnText, a.accent)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(a.btnText, a.accentHover)).toBeGreaterThanOrEqual(4.5);
        } else {
          // A refused colour always comes with a nearby one that passes.
          expect(s, `${p.id} ${hex}`).not.toBeNull();
          expect(theme.accentColors(p, s!)).not.toBeNull();
        }
      }
    }
  });

  it('bronze is too light for buttons with light text on Ivory, and a darker bronze is offered', () => {
    const ivory = theme.paletteOf('ivory');
    expect(theme.accentColors(ivory, '#A9744A')).toBeNull();
    const v = theme.validateTheme({ palette: 'ivory', accent: '#A9744A', fonts: 'classic', buttons: 'square' });
    expect(v).toMatchObject({ ok: false, error: expect.stringMatching(/hard to read on Ivory\. #[0-9A-F]{6} is close and passes\./) });
  });
});

describe('the CSS', () => {
  it('is built only from the fixed choices: anything else is refused', () => {
    const ok = { palette: 'slate', accent: null, fonts: 'editorial', buttons: 'pill' };
    expect(theme.validateTheme(ok)).toEqual({ ok: true, value: ok });
    for (const bad of [
      { ...ok, palette: 'x;}body{display:none' },
      { ...ok, fonts: 'comic' },
      { ...ok, buttons: 'round' },
      { ...ok, accent: 'red;}' },
      { ...ok, accent: '#12345' },
    ])
      expect(theme.validateTheme(bad).ok, JSON.stringify(bad)).toBe(false);
    const css = theme.themeCss({ ...ok, accent: '#d4a017' });
    expect(css.startsWith(':root{color-scheme:dark;--bg:#0B0D10;')).toBe(true);
    expect(css).toContain('--accent:#D4A017;');
    // An accent that would not be readable never reaches the page: the palette's own is used.
    expect(theme.themeCss({ ...ok, accent: '#4F6DDB' })).toContain('--accent:#8EA8C6;');
    expect(css).toContain('--radius-btn:999px;');
    expect(css).not.toMatch(/[<>]|<\/style/i);
  });

  it('a light palette darkens the logo and keeps menu colours dark enough to read', () => {
    const css = theme.themeCss({ palette: 'paper', accent: null, fonts: 'classic', buttons: 'square' });
    expect(css).toContain('color-scheme:light');
    expect(css).toContain('--logo-filter:invert(1)');
    expect(css).toContain('--season-lmax:0.5');
  });
});

describe('saving', () => {
  const put = (body: unknown, origin = 'http://localhost') =>
    api.PUT(new Request('http://localhost/api/admin/site-theme', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify(body) }));

  it('shows the original look until saved; saves; resets; only admins from this site', async () => {
    const db = d1(sqlite);
    expect(await theme.getSiteTheme(db)).toBeNull();
    const t = { palette: 'ivory', accent: null, fonts: 'bold', buttons: 'soft' };
    expect((await put({ theme: t })).status).toBe(200);
    expect(await theme.getSiteTheme(db)).toEqual(t);
    expect((await put({ theme: { ...t, palette: 'neon' } })).status).toBe(400);
    expect((await put({ reset: true })).status).toBe(200);
    expect(await theme.getSiteTheme(db)).toBeNull();
    expect((await put({ theme: t }, 'https://evil.example')).status).toBe(403);
    session = null;
    expect((await put({ theme: t })).status).toBe(401);
  });

  it('a broken row or table shows the original look', async () => {
    sqlite.exec(`INSERT INTO site_theme (id, data) VALUES (1, '{"palette":"nope"}')`);
    expect(await theme.getSiteTheme(d1(sqlite))).toBeNull();
    theme.resetThemeCache();
    sqlite.exec('DROP TABLE site_theme');
    expect(await theme.getSiteTheme(d1(sqlite))).toBeNull();
  });
});

describe('a palette that follows the device', () => {
  it('Left Hand Dev: paper by day, ink when the device asks for dark, with everything that depends on it', () => {
    const v = theme.validateTheme({ palette: 'lhd', fonts: 'lhd', buttons: 'pill' });
    expect(v.ok).toBe(true);
    const css = theme.themeCss((v as { value: import("@/lib/site-theme").SiteTheme }).value);
    const [day, night] = css.split('@media (prefers-color-scheme: dark)');
    expect(day).toContain('--bg:#F4F4F1');
    expect(day).toContain('color-scheme:light');
    expect(night).toContain('--bg:#1B1E23');
    expect(night).toContain('color-scheme:dark');
    expect(night).toContain('--logo-filter:none');
    expect(night).not.toContain('--photo-filter');
    const [toneDay, toneNight] = theme.themeCss((v as { value: import("@/lib/site-theme").SiteTheme }).value, ':root', true).split('@media (prefers-color-scheme: dark)');
    expect(toneDay).toContain('--photo-filter:grayscale(0.2)');
    expect(toneNight).toContain('--photo-filter:grayscale(0.35)');
    expect(night).toContain('--season-lmin:0.66');
    expect(day).toContain('--font-display:var(--font-bricolage)');
  });

  it('an accent of the owner’s own must read on both', () => {
    // Fine on paper, unreadable as link text on ink.
    expect(theme.accentColors(theme.paletteOf('lhd-paper'), '#2A1F5C')).not.toBeNull();
    expect(theme.accentColors(theme.paletteOf('lhd-ink'), '#2A1F5C')).toBeNull();
    expect(theme.validateTheme({ palette: 'lhd', fonts: 'lhd', buttons: 'pill', accent: '#2A1F5C' }).ok).toBe(false);
    expect(theme.validateTheme({ palette: 'lhd-paper', fonts: 'lhd', buttons: 'pill', accent: '#2A1F5C' }).ok).toBe(true);
  });

  it('only palettes that exist, and only light ones, have night colours', () => {
    for (const p of theme.PALETTES.filter((x) => x.dark)) {
      expect(p.scheme, p.id).toBe('light');
      expect(theme.paletteOf(p.dark!).id, p.id).toBe(p.dark);
      expect(theme.paletteOf(p.dark!).scheme, p.id).toBe('dark');
    }
  });
});

describe('photo tone', () => {
  it('only 4U3D tones its photos; every other site shows them as taken', async () => {
    const { SITES } = await import('@/lib/sites');
    for (const [key, s] of Object.entries(SITES as Record<string, { photoTone?: string }>)) expect(s.photoTone, key).toBe(key === '3d4u' ? 'moody' : undefined);
    const dark = { palette: 'forest', accent: null, fonts: 'bold', buttons: 'soft' } as const;
    expect(theme.themeCss(dark)).not.toContain('--photo-filter');
    expect(theme.themeCss(dark, ':root', true)).toContain('--photo-vignette:1');
    expect(theme.photoToneCss()).toContain('--photo-filter:grayscale(0.35)');
    const css = readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');
    expect(css).toMatch(/--photo-filter: none;/);
    expect(css).toMatch(/--photo-vignette: 0;/);
  });
});
