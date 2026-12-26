// A new site's starting look (lib/site-look.ts): inherited from an old website's CSS, or its template's. The
// CSS below is made up (no real client's site), shaped like the ways real sites write their styles.
import { describe, expect, it } from 'vitest';
import * as ns from '../scripts/new-site.mjs';
import { lookFromStyle, lookGaps, lookSql, parseColor, parseCss, parseLookSpec, readStyle, SIMPLE_LOOKS, templateLook } from '@/lib/site-look';
import { TEMPLATES } from '@/components/site-sections/templates';
import { validateTheme } from '@/lib/site-theme';

/** Paper and purple in CSS variables, its own dark mode, a mono and a handwriting font, small button corners. */
const NOTEBOOK = `
@import url("/fonts.css");
:root { --paper: #f4f4f1; --ink: #1c1f24; --mark: #4e2a84; --sans: "Bricolage", system-ui, sans-serif; --hand: "Scrawl Pen", cursive; }
:root[data-theme="dark"] { --paper: #1b1e23; --ink: #e8eaee; --mark: #b48ef0; }
body { color: var(--ink); background-color: var(--paper); font-family: var(--sans);
  background-image: linear-gradient(var(--ink) 1px, transparent 1px); }
a { color: inherit; }
.btn { background: var(--ink); color: var(--paper); border-radius: 3px; box-shadow: 4px 4px 0 var(--mark); }
:focus-visible { outline: 3px solid var(--mark); }
.tag { border: 1.5px solid var(--mark); rotate: -3deg; font-family: "Typewriter Mono", monospace; }
.note { border-left: 3px solid var(--mark); }`;

/** A dark restaurant site: plain colours, a serif heading font, a gold accent on links, pill buttons. */
const BISTRO = `
/* theme */
html, body { background: #120f0c url(/grain.png); color: rgb(236, 230, 218); font-family: 'Montserrat', sans-serif; }
h1, h2 { font-family: "Cormorant Garamond", Georgia, serif; }
a, a:hover { color: #c9a45a; }
button, .button { border-radius: 999px; background-color: #C9A45A; }
@media (max-width: 600px) { body { font-size: 15px; } }`;

/** A bright shop with a brand variable and an accent that is too light to read as a button on white. */
const SUNNY = `
:root { --brand-color: #ffe14d; }
body { background: #ffffff; color: #222; font-family: Inter, Arial, sans-serif; }
.cta { background: var(--brand-color); border-radius: .5rem; }
a { color: var(--brand-color); }`;

describe('reading an old site', () => {
  it('parses colours in the forms CSS writes them', () => {
    expect(parseColor('#abc')).toEqual({ hex: '#AABBCC', alpha: 1 });
    expect(parseColor('#4e2a8480')?.alpha).toBeCloseTo(0.5, 1);
    expect(parseColor('rgb(74 134 204 / 6%)')).toEqual({ hex: '#4A86CC', alpha: 0.06 });
    expect(parseColor('hsl(0, 100%, 50%)')?.hex).toBe('#FF0000');
    expect(parseColor('white')?.hex).toBe('#FFFFFF');
    expect(parseColor('transparent')).toBeNull();
    expect(parseColor('linear-gradient(red, blue)')).toBeNull();
  });

  it('keeps dark-mode rules apart, by @media and by selector', () => {
    const rules = parseCss(`${NOTEBOOK} @media (prefers-color-scheme: dark) { body { color: #fff; } }`);
    expect(rules.filter((r) => r.dark).map((r) => r.selector)).toEqual([':root[data-theme="dark"]', 'body']);
    expect(rules.find((r) => r.selector === 'body' && !r.dark)?.decls['background-color']).toBe('var(--paper)');
  });

  it('a paper-and-purple notebook site: its exact colours by day and night, its corners, offset buttons and Light / Dark switch', () => {
    const found = readStyle(NOTEBOOK);
    expect(found).toMatchObject({ bg: '#F4F4F1', text: '#1C1F24', accent: '#4E2A84', hasDark: true, bodyFont: 'Bricolage', buttonRadius: 3, buttonShadow: true, themeSwitch: true });
    expect(found.dark).toEqual({ bg: '#1B1E23', text: '#E8EAEE', accent: '#B48EF0', surface: null });
    const { theme, reasons } = lookFromStyle(found);
    expect(theme).toEqual({
      palette: 'custom',
      accent: null,
      fonts: 'lhd',
      buttons: 'square',
      colors: { light: { bg: '#F4F4F1', text: '#1C1F24', accent: '#4E2A84' }, dark: { bg: '#1B1E23', text: '#E8EAEE', accent: '#B48EF0' } },
      radius: 3,
      buttonStyle: 'offset',
      toggle: true,
    });
    expect(validateTheme(theme).ok).toBe(true);
    expect(reasons[0]).toMatch(/exactly the old site's.*by night page #1B1E23.*Light \/ Dark switch/);
    expect(reasons.join(' ')).toMatch(/corners exactly 3px, with the hard offset shadow/);
  });

  it('a dark bistro: its exact dark colours and gold, serif headings, pill buttons', () => {
    const found = readStyle(BISTRO);
    expect(found).toMatchObject({ bg: '#120F0C', text: '#ECE6DA', accent: '#C9A45A', hasDark: false, headingFont: 'Cormorant Garamond', buttonRadius: 999, buttonShadow: false, dark: null });
    const { theme } = lookFromStyle(found);
    expect(validateTheme(theme).ok).toBe(true);
    expect(theme).toEqual({ palette: 'custom', accent: null, fonts: 'classic', buttons: 'pill', colors: { light: { bg: '#120F0C', text: '#ECE6DA', accent: '#C9A45A' } } });
  });

  it('night colours that can’t be read are left out, and the day ones kept exactly, with a reason', () => {
    const css = `${NOTEBOOK}\n:root[data-theme="dark"] { --ink: #2A2D33; }`;
    const { theme, reasons } = lookFromStyle(readStyle(css));
    expect(theme).toMatchObject({ palette: 'custom', colors: { light: { bg: '#F4F4F1' } } });
    expect(theme.colors?.dark).toBeUndefined();
    expect(theme).not.toHaveProperty('toggle');
    expect(reasons[0]).toMatch(/night colors were left out/);
  });

  it('a dark rule for something on the page is not the page’s own dark colours', () => {
    const css = `:root[data-theme="dark"] .stamp { color: #1b1e23; background: #ffffff; }\n${NOTEBOOK}`;
    expect(readStyle(css).dark).toEqual({ bg: '#1B1E23', text: '#E8EAEE', accent: '#B48EF0', surface: null });
  });

  it('a card colour is kept as the cards’ own', () => {
    const { theme } = lookFromStyle(readStyle(`${NOTEBOOK}\n:root { --card: #FBFBF9; }`));
    expect(theme.colors?.light.surface).toBe('#FBFBF9');
  });

  it('an accent too light for buttons is moved to the nearest readable shade, never saved unreadable', () => {
    const found = readStyle(SUNNY);
    expect(found.accent).toBe('#FFE14D');
    const { theme, reasons } = lookFromStyle(found);
    expect(validateTheme(theme).ok).toBe(true);
    expect(theme.accent).not.toBe('#FFE14D');
    expect(reasons.join(' ')).toMatch(/isn't readable/);
    expect(theme).toMatchObject({ fonts: 'modern', buttons: 'soft' });
  });

  it('a site with no CSS to speak of still gets a valid look', () => {
    const { theme } = lookFromStyle(readStyle(''));
    expect(validateTheme(theme).ok).toBe(true);
    expect(theme.buttons).toBe('soft');
  });

  it('says what of the old style publiSH cannot show', () => {
    const gaps = lookGaps(NOTEBOOK).join(' ');
    expect(gaps).toMatch(/Typewriter Mono/);
    expect(gaps).toMatch(/offset shadow/);
    expect(gaps).toMatch(/grid page background/);
    expect(gaps).toMatch(/Tilted/);
    // Fonts a pairing stands in for are not gaps.
    expect(lookGaps(BISTRO).join(' ')).not.toMatch(/Cormorant|Georgia|Montserrat/);
  });
});

describe('a site with no old one', () => {
  it('every template a site can start from has a look, so none opens in the platform fallback', () => {
    for (const key of ns.TEMPLATE_KEYS) {
      const t = templateLook(key);
      expect(t, key).not.toBeNull();
      expect(validateTheme(t).ok, key).toBe(true);
    }
    expect(Object.keys(SIMPLE_LOOKS).sort()).toEqual(TEMPLATES.filter((t) => !t.ownLook).map((t) => t.key).sort());
  });

  it('a designed template starts with its own look', () => {
    expect(templateLook('kiln')).toEqual({ palette: 'clay', accent: null, fonts: 'editorial', buttons: 'soft' });
    expect(templateLook('nope')).toBeNull();
  });
});

describe('--look and the saved row', () => {
  it('takes palette,fonts,buttons[,accent] and refuses anything Site style would', () => {
    expect(parseLookSpec('paper, modern, square')).toEqual({ ok: true, value: { palette: 'paper', accent: null, fonts: 'modern', buttons: 'square' } });
    expect(parseLookSpec('ivory,classic,soft,#8a5a33')).toMatchObject({ ok: true, value: { accent: '#8A5A33' } });
    const bad = parseLookSpec('paper,comic,square');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/fonts: classic editorial/);
  });

  it('writes the same site_theme row Admin → Site style saves', () => {
    expect(lookSql({ palette: 'paper', accent: null, fonts: 'modern', buttons: 'square' })).toBe(
      `INSERT INTO site_theme (id, data, updated_at) VALUES (1, '{"palette":"paper","accent":null,"fonts":"modern","buttons":"square"}', CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP;`
    );
    expect(() => lookSql({ palette: 'nope', accent: null, fonts: 'modern', buttons: 'square' })).toThrow();
  });

  it('new-site takes --from and --look and checks their shape before anything is made', () => {
    const base = ['bakery', '--name', 'Corner Bakery', '--email', 'hello@example.com'];
    const o = ns.parseArgs([...base, '--from', 'https://old.example/', '--look', 'paper,modern,square']);
    expect(o).toMatchObject({ from: 'https://old.example/', look: 'paper,modern,square' });
    expect(ns.checkArgs(o)).toEqual([]);
    expect(ns.checkArgs(ns.parseArgs([...base, '--from', 'old.example']))).toEqual([expect.stringMatching(/^--from/)]);
    expect(ns.checkArgs(ns.parseArgs([...base, '--look', 'paper']))).toEqual([expect.stringMatching(/^--look/)]);
  });
});
