// The site's look, chosen in Admin → Pages → Site style: a colour palette (dark or light), an optional
// accent colour of the owner's own, a font pairing and a button shape. Turned into CSS custom
// properties on :root (app/layout.tsx). Every palette and every accepted accent passes WCAG AA for
// text (__tests__/site-theme.test.ts). The admin keeps its own fixed look (admin-layout.module.css).
import { contrast, HEX, mix, nearestReadable } from './color';

export interface Palette {
  id: string;
  name: string;
  scheme: 'dark' | 'light';
  bg: string;
  bg2: string;
  raised: string;
  text: string;
  strong: string;
  muted: string;
  subtle: string;
  error: string;
  warn: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentHover: string;
  btnText: string;
  /**
   * A palette that follows the visitor's device: these colours by day, and the palette with this id
   * when the device asks for dark (prefers-color-scheme). Every check runs on both.
   */
  dark?: string;
}

export const PALETTES: Palette[] = [
  { id: 'bronze', name: 'Bronze', scheme: 'dark', bg: '#0D0C0B', bg2: '#151311', raised: '#1B1916', text: '#ECE6DA', strong: '#F5F0E6', muted: '#A39C90', subtle: '#8F887C', error: '#F08A7E', warn: '#E2B866', border: '#2A2622', borderStrong: '#3A342E', accent: '#A9744A', accentHover: '#BD8A5F', btnText: '#0D0C0B' },
  { id: 'forest', name: 'Forest', scheme: 'dark', bg: '#0B0F0C', bg2: '#111713', raised: '#17201A', text: '#E3EADF', strong: '#F1F5EC', muted: '#9BA898', subtle: '#889585', error: '#F08A7E', warn: '#E2B866', border: '#223027', borderStrong: '#304236', accent: '#8EAD6D', accentHover: '#A7C486', btnText: '#0B0F0C' },
  { id: 'slate', name: 'Slate', scheme: 'dark', bg: '#0B0D10', bg2: '#12151A', raised: '#181C22', text: '#E3E7EC', strong: '#F2F5F8', muted: '#9DA5B0', subtle: '#8A929D', error: '#F08A7E', warn: '#E2B866', border: '#232931', borderStrong: '#333B46', accent: '#8EA8C6', accentHover: '#A9C0DA', btnText: '#0B0D10' },
  { id: 'oxblood', name: 'Oxblood', scheme: 'dark', bg: '#0F0A0A', bg2: '#171010', raised: '#1E1616', text: '#EEE4E1', strong: '#F8F0ED', muted: '#AB9894', subtle: '#998581', error: '#F49A8C', warn: '#E2B866', border: '#2F2221', borderStrong: '#412E2C', accent: '#C9706A', accentHover: '#D98A84', btnText: '#0F0A0A' },
  { id: 'ink', name: 'Ink and gold', scheme: 'dark', bg: '#08090C', bg2: '#0F1116', raised: '#151821', text: '#E7E5DF', strong: '#F5F3ED', muted: '#9E9C96', subtle: '#8B8983', error: '#F08A7E', warn: '#E2B866', border: '#22252E', borderStrong: '#31353F', accent: '#C8A45A', accentHover: '#D9B872', btnText: '#08090C' },
  { id: 'ivory', name: 'Ivory', scheme: 'light', bg: '#F6F1E7', bg2: '#EEE7DA', raised: '#FFFDF8', text: '#2B251E', strong: '#17130F', muted: '#5C5449', subtle: '#655D52', error: '#A3352B', warn: '#7D5300', border: '#DDD3C2', borderStrong: '#C6B9A3', accent: '#8A5A33', accentHover: '#6E4526', btnText: '#FBF7F0' },
  // Added for the templates (components/site-sections/templates.ts); any site can pick them.
  { id: 'clay', name: 'Terracotta', scheme: 'light', bg: '#EEF0F1', bg2: '#E3E6E8', raised: '#FAFBFB', text: '#283038', strong: '#141A20', muted: '#4E5862', subtle: '#56616B', error: '#A3352B', warn: '#7A5200', border: '#D3D8DC', borderStrong: '#BBC2C8', accent: '#A8441F', accentHover: '#8A3517', btnText: '#FAFBFB' },
  { id: 'sage', name: 'Sage', scheme: 'light', bg: '#EDF1EA', bg2: '#E2E8DE', raised: '#FAFCF8', text: '#26302A', strong: '#131A15', muted: '#4D5A51', subtle: '#56635A', error: '#A3352B', warn: '#735000', border: '#D2DACD', borderStrong: '#B9C4B3', accent: '#3B6A47', accentHover: '#2D5337', btnText: '#FAFCF8' },
  { id: 'blush', name: 'Blush', scheme: 'light', bg: '#F8EEEF', bg2: '#F1E3E5', raised: '#FFFAFA', text: '#33242A', strong: '#1C1216', muted: '#64505A', subtle: '#6A5660', error: '#9E2F2A', warn: '#7A4F00', border: '#E6D2D6', borderStrong: '#D4B8BE', accent: '#A8325A', accentHover: '#8A2649', btnText: '#FFFAFA' },
  { id: 'citrus', name: 'Citrus', scheme: 'light', bg: '#FBF5E4', bg2: '#F4EBD2', raised: '#FFFCF3', text: '#1F3326', strong: '#102016', muted: '#4A5A4D', subtle: '#506152', error: '#A3352B', warn: '#7A4F00', border: '#E6DCC0', borderStrong: '#D5C7A2', accent: '#B23E0C', accentHover: '#922F06', btnText: '#FFFCF3' },
  { id: 'cobalt', name: 'Cobalt', scheme: 'light', bg: '#F1F3F9', bg2: '#E5E9F3', raised: '#FFFFFF', text: '#1D2335', strong: '#0D1222', muted: '#4A5266', subtle: '#525A6E', error: '#A3352B', warn: '#735000', border: '#D3D9E8', borderStrong: '#B9C1D6', accent: '#2142C4', accentHover: '#1833A0', btnText: '#FFFFFF' },
  { id: 'noir', name: 'Noir and lime', scheme: 'dark', bg: '#0A0A0A', bg2: '#121212', raised: '#191919', text: '#E9E9E6', strong: '#F7F7F4', muted: '#A2A29C', subtle: '#8E8E88', error: '#F08A7E', warn: '#E2B866', border: '#262626', borderStrong: '#363636', accent: '#C8EE45', accentHover: '#D8F56F', btnText: '#0A0A0A' },
  { id: 'midnight', name: 'Midnight and pink', scheme: 'dark', bg: '#0D0B18', bg2: '#141123', raised: '#1B172E', text: '#E8E5F2', strong: '#F6F4FC', muted: '#A39DB8', subtle: '#9089A6', error: '#F49A8C', warn: '#E2B866', border: '#262138', borderStrong: '#352E4C', accent: '#F06BAE', accentHover: '#F58CC1', btnText: '#0D0B18' },
  // Left Hand Dev's own colours (publiSH uses them): paper and purple by day, ink and lilac by night.
  { id: 'lhd', name: 'Left Hand Dev, light or dark', scheme: 'light', dark: 'lhd-ink', bg: '#F4F4F1', bg2: '#EBE8F1', raised: '#FBFBF9', text: '#1C1F24', strong: '#111318', muted: '#4A515C', subtle: '#4F5662', error: '#A3352B', warn: '#735000', border: '#DCDBE0', borderStrong: '#C3C1CB', accent: '#4E2A84', accentHover: '#3E2069', btnText: '#FBFBF9' },
  { id: 'lhd-paper', name: 'Left Hand Dev paper', scheme: 'light', bg: '#F4F4F1', bg2: '#EBE8F1', raised: '#FBFBF9', text: '#1C1F24', strong: '#111318', muted: '#4A515C', subtle: '#4F5662', error: '#A3352B', warn: '#735000', border: '#DCDBE0', borderStrong: '#C3C1CB', accent: '#4E2A84', accentHover: '#3E2069', btnText: '#FBFBF9' },
  { id: 'lhd-ink', name: 'Left Hand Dev ink', scheme: 'dark', bg: '#1B1E23', bg2: '#23272E', raised: '#2A2F37', text: '#E8EAEE', strong: '#F5F6F8', muted: '#B9BFC8', subtle: '#A7AEB8', error: '#FF9B8F', warn: '#E2B866', border: '#30353D', borderStrong: '#424852', accent: '#B48EF0', accentHover: '#C7A8F4', btnText: '#1B1E23' },
  { id: 'paper', name: 'Paper and navy', scheme: 'light', bg: '#F4F4F1', bg2: '#EAEAE5', raised: '#FFFFFF', text: '#23262B', strong: '#111316', muted: '#53585F', subtle: '#5D6269', error: '#A3352B', warn: '#755000', border: '#D8D9D3', borderStrong: '#C2C4BD', accent: '#2F4A6B', accentHover: '#223851', btnText: '#F7F8FA' },
];

export interface FontPairing {
  id: string;
  name: string;
  display: string;
  ui: string;
}

const STACK = {
  cormorant: "var(--font-cormorant-garamond), 'Cormorant Garamond', Georgia, serif",
  playfair: "var(--font-playfair-display), 'Playfair Display', Georgia, serif",
  dmSerif: "var(--font-dm-serif-display), 'DM Serif Display', Georgia, serif",
  montserrat: "var(--font-montserrat), 'Montserrat', 'Helvetica Neue', Arial, sans-serif",
  grotesk: "var(--font-space-grotesk), 'Space Grotesk', 'Helvetica Neue', Arial, sans-serif",
  bebas: "var(--font-bebas-neue), 'Bebas Neue', Impact, 'Arial Narrow', sans-serif",
  bricolage: "var(--font-bricolage), 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif",
};

export const PAIRINGS: FontPairing[] = [
  { id: 'classic', name: 'Classic', display: STACK.cormorant, ui: STACK.montserrat },
  { id: 'editorial', name: 'Editorial', display: STACK.playfair, ui: STACK.montserrat },
  { id: 'bold', name: 'Bold serif', display: STACK.dmSerif, ui: STACK.grotesk },
  { id: 'modern', name: 'Modern', display: STACK.grotesk, ui: STACK.montserrat },
  { id: 'poster', name: 'Poster', display: STACK.bebas, ui: STACK.grotesk },
  // Left Hand Dev's typeface for headings and text alike.
  { id: 'lhd', name: 'Bricolage', display: STACK.bricolage, ui: STACK.bricolage },
];

export const SHAPES = [
  { id: 'square', name: 'Square', btn: '0px', box: '0px' },
  { id: 'soft', name: 'Soft', btn: '6px', box: '6px' },
  { id: 'pill', name: 'Pill', btn: '999px', box: '14px' },
] as const;

export interface SiteTheme {
  palette: string;
  /** The owner's own accent (#rrggbb), or null for the palette's. */
  accent: string | null;
  fonts: string;
  buttons: string;
}

export const DEFAULT_THEME: SiteTheme = { palette: 'bronze', accent: null, fonts: 'classic', buttons: 'square' };

export const paletteOf = (id: string) => PALETTES.find((p) => p.id === id) ?? PALETTES[0];

/** The palette itself, then its night colours if it follows the device. */
export const schemesOf = (p: Palette): Palette[] => (p.dark ? [p, paletteOf(p.dark)] : [p]);

/** Text (and links) must reach 4.5:1, as WCAG AA asks for normal-size text. */
export const MIN_TEXT = 4.5;

export interface AccentColors {
  accent: string;
  accentHover: string;
  btnText: string;
}

/**
 * The accent, its hover/link shade and the button text for a palette. A custom accent is used as the
 * button colour; its hover shade is moved until it reads as link text on the page, and the button text
 * is whichever of the palette's darkest or lightest colour reads better. Returns null if the buttons
 * would not be readable; `suggestAccent` then finds a nearby colour that is.
 */
export function accentColors(p: Palette, accent: string | null): AccentColors | null {
  if (!accent) return { accent: p.accent, accentHover: p.accentHover, btnText: p.btnText };
  if (!HEX.test(accent)) return null;
  const toward = p.scheme === 'dark' ? '#FFFFFF' : '#000000';
  const hover = nearestReadable(mix(accent, toward, 0.12), [p.bg, p.bg2], MIN_TEXT);
  if (!hover) return null;
  const dark = p.scheme === 'dark' ? p.bg : p.strong;
  const light = p.scheme === 'dark' ? p.strong : p.raised;
  const btnText = [dark, light].sort((a, b) => Math.min(contrast(b, accent), contrast(b, hover)) - Math.min(contrast(a, accent), contrast(a, hover)))[0];
  if (contrast(btnText, accent) < MIN_TEXT || contrast(btnText, hover) < MIN_TEXT) return null;
  return { accent: accent.toUpperCase(), accentHover: hover, btnText };
}

/** The nearest colour to `accent` that works as a button and link colour on this palette. */
export function suggestAccent(p: Palette, accent: string): string | null {
  if (!HEX.test(accent)) return null;
  if (accentColors(p, accent)) return accent.toUpperCase();
  for (let i = 1; i <= 40; i++) {
    for (const towards of ['#FFFFFF', '#000000']) {
      const c = mix(accent, towards, i / 40);
      if (accentColors(p, c)) return c;
    }
  }
  return null;
}

export function validateTheme(body: unknown): { ok: true; value: SiteTheme } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const palette = PALETTES.find((p) => p.id === b.palette);
  if (!palette) return { ok: false, error: 'Pick one of the colour palettes.' };
  const fonts = PAIRINGS.find((f) => f.id === b.fonts);
  if (!fonts) return { ok: false, error: 'Pick one of the font pairings.' };
  const buttons = SHAPES.find((s) => s.id === b.buttons);
  if (!buttons) return { ok: false, error: 'Pick a button shape.' };
  let accent: string | null = null;
  if (b.accent != null && b.accent !== '') {
    if (typeof b.accent !== 'string' || !HEX.test(b.accent)) return { ok: false, error: 'The accent colour must look like #A9744A.' };
    if (schemesOf(palette).some((p) => !accentColors(p, b.accent as string))) {
      const s = palette.dark ? null : suggestAccent(palette, b.accent);
      return { ok: false, error: `That accent would make buttons or links hard to read on ${palette.name}.${s ? ` ${s} is close and passes.` : ''}` };
    }
    accent = b.accent.toUpperCase();
  }
  return { ok: true, value: { palette: palette.id, accent, fonts: fonts.id, buttons: buttons.id } };
}

/** For the page builder (ValidateOptions.look): a template's look, checked like a saved style. */
export function checkLook(raw: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const v = validateTheme(raw);
  return v.ok ? { ok: true, value: { ...v.value } } : v;
}

/**
 * The :root rules for a theme (or another selector's, e.g. the admin shell's). Built only from the lists
 * above and checked hex colours.
 */
export function themeCss(t: SiteTheme, selector = ':root', photoTone = false): string {
  const p = paletteOf(t.palette);
  const f = PAIRINGS.find((x) => x.id === t.fonts) ?? PAIRINGS[0];
  const s = SHAPES.find((x) => x.id === t.buttons) ?? SHAPES[0];
  const rule = (pal: Palette) => `${selector}{${Object.entries({ ...paletteVars(pal, t.accent, f, s), ...(photoTone ? photoToneVars(pal.scheme) : {}) }).map(([k, v]) => `${k}:${v}`).join(';')}}`;
  // A palette that follows the device: its night colours (and everything that depends on light or
  // dark) apply when the device asks for dark.
  return p.dark ? `${rule(p)}@media (prefers-color-scheme: dark){${rule(paletteOf(p.dark))}}` : rule(p);
}

/**
 * 4U3D's photo tone (SiteConfig.photoTone 'moody'): greyer, warmer and darker on a dark page, a lighter
 * touch on a light one, with a vignette. Every other site shows photos as taken (globals.css).
 */
export function photoToneVars(scheme: 'light' | 'dark'): Record<string, string> {
  return scheme === 'light'
    ? {
        '--photo-filter': 'grayscale(0.2) sepia(0.08) contrast(1.04) brightness(0.96) saturate(0.95)',
        '--photo-filter-hover': 'grayscale(0.1) sepia(0.06) contrast(1.04) brightness(1) saturate(1)',
        '--photo-vignette': '1',
      }
    : {
        '--photo-filter': 'grayscale(0.35) sepia(0.12) contrast(1.06) brightness(0.74) saturate(0.9)',
        '--photo-filter-hover': 'grayscale(0.2) sepia(0.1) contrast(1.06) brightness(0.84) saturate(0.95)',
        '--photo-vignette': '1',
      };
}

/** The photo tone alone, for a site with the tone and no saved style (the original look is dark). */
export function photoToneCss(selector = ':root'): string {
  return `${selector}{${Object.entries(photoToneVars('dark')).map(([k, v]) => `${k}:${v}`).join(';')}}`;
}

function paletteVars(p: Palette, accent: string | null, f: FontPairing, s: (typeof SHAPES)[number]): Record<string, string> {
  const a = accentColors(p, accent) ?? accentColors(p, null)!;
  const light = p.scheme === 'light';
  const vars: Record<string, string> = {
    'color-scheme': p.scheme,
    '--bg': p.bg,
    '--bg-secondary': p.bg2,
    '--bg-raised': p.raised,
    '--text': p.text,
    '--text-strong': p.strong,
    '--text-muted': p.muted,
    '--text-subtle': p.subtle,
    '--form-error-text': p.error,
    '--warn-text': p.warn,
    '--border': p.border,
    '--border-strong': p.borderStrong,
    '--accent': a.accent,
    '--accent-hover': a.accentHover,
    '--btn-text': a.btnText,
    '--font-display': f.display,
    '--font-ui': f.ui,
    '--radius-btn': s.btn,
    '--radius-box': s.box,
    // The logo is drawn in light strokes for the dark site; on a light palette it is shown dark.
    '--logo-filter': light ? 'invert(1) hue-rotate(180deg) brightness(0.9)' : 'none',
    // Menu colours are picked for any palette; text in them is kept light (dark palettes) or dark (light).
    '--season-lmin': light ? '0' : '0.66',
    '--season-lmax': light ? '0.5' : '1',
  };
  return vars;
}

// ── Storage (D1 table site_theme, migration 0051). No row = the original look. ────────────────────

const TTL_MS = 15_000;
let cached: { theme: SiteTheme | null; at: number } | null = null;

export function resetThemeCache() {
  cached = null;
}

export async function getSiteTheme(db: D1Database, now = Date.now()): Promise<SiteTheme | null> {
  if (cached && now - cached.at < TTL_MS) return cached.theme;
  let theme: SiteTheme | null = null;
  try {
    const row = await db.prepare('SELECT data FROM site_theme WHERE id = 1').first<{ data: string }>();
    if (row) {
      const v = validateTheme(JSON.parse(row.data));
      theme = v.ok ? v.value : null;
    }
  } catch (err) {
    console.error('[theme] read failed; showing the original look', err);
  }
  cached = { theme, at: now };
  return theme;
}

export async function saveSiteTheme(db: D1Database, t: SiteTheme | null): Promise<void> {
  if (!t) await db.prepare('DELETE FROM site_theme WHERE id = 1').run();
  else
    await db
      .prepare(`INSERT INTO site_theme (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
      .bind(JSON.stringify(t))
      .run();
  resetThemeCache();
}

/**
 * Every site's admin and editor (app/(admin)/admin/layout.tsx, decided 2026-12-06): publiSH's own look,
 * Left Hand Dev's colours light or dark with the device, with soft corners for a dense tool.
 */
export const ADMIN_THEME: SiteTheme = { palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'soft' };
