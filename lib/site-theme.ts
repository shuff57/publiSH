// The site's look, chosen in Admin → Pages → Site style: a colour palette (dark or light), an optional
// accent colour of the owner's own, a font pairing and a button shape. Turned into CSS custom
// properties on :root (app/layout.tsx). Every palette and every accepted accent passes WCAG AA for
// text (__tests__/site-theme.test.ts). The admin keeps its own fixed look (admin-layout.module.css).
import { contrast, HEX, luminance, mix, nearestReadable } from './color';
import { checkFontRef, fontFaceCss, type FontRef } from './font-files';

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
  /** Its dark half shows only when the visitor picks it with the Light / Dark switch, never by the device's setting. */
  manualDark?: true;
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
  // A plain white shop window with a black button, and a warm near-black with gold by the switch only.
  { id: 'gallery', name: 'Gallery white, with a dark switch', scheme: 'light', dark: 'gallery-night', manualDark: true, bg: '#FFFFFF', bg2: '#F7F7F5', raised: '#FFFFFF', text: '#0A0A0A', strong: '#000000', muted: '#6B6B6B', subtle: '#707070', error: '#B00020', warn: '#92400E', border: '#E5E5E3', borderStrong: '#CFCFCC', accent: '#0A0A0A', accentHover: '#333333', btnText: '#FFFFFF' },
  { id: 'gallery-night', name: 'Gallery night', scheme: 'dark', bg: '#0C0A09', bg2: '#1C1917', raised: '#1C1917', text: '#FAFAF9', strong: '#FFFFFF', muted: '#A8A29E', subtle: '#8F8A86', error: '#F87171', warn: '#FBBF24', border: '#292524', borderStrong: '#3A3533', accent: '#CA8A04', accentHover: '#D97706', btnText: '#0C0A09' },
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

/** The handwriting and code voices before a site picks its own (globals.css sets the same). */
export const HAND_STACK = "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive";
export const MONO_STACK = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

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

/** The owner's exact colours for one mode (Admin → Site style → Your own colours). The rest is worked out from them. */
export interface ColorSet {
  bg: string;
  text: string;
  accent: string;
  /** Cards and raised boxes; worked out from the page colour when left out. */
  surface?: string;
}

export interface SiteTheme {
  /** A PALETTES id, or CUSTOM_PALETTE with `colors`. */
  palette: string;
  /** The owner's own accent (#rrggbb), or null for the palette's. */
  accent: string | null;
  fonts: string;
  buttons: string;
  /** palette CUSTOM_PALETTE: exact colours by day, and by night when the site has a dark mode. */
  colors?: { light: ColorSet; dark?: ColorSet };
  /** Corner size in px for buttons, photos and boxes, in place of the shape's own. */
  radius?: number;
  /** 'offset': buttons in the text colour with a hard accent shadow that lifts on hover. Default: filled with the accent. */
  buttonStyle?: 'solid' | 'offset';
  /** A Light / Dark switch in the header for visitors (only for colours with a night mode). */
  toggle?: boolean;
  /**
   * The site's own fonts (lib/font-files.ts) by role, in place of the pairing's: headings and text, and two more
   * voices custom CSS can use, handwriting (--font-hand) and code (--font-mono).
   */
  fontFiles?: Partial<Record<FontRole, FontRef>>;
}

export const FONT_ROLES = [
  { id: 'display', name: 'Headings' },
  { id: 'ui', name: 'Text' },
  { id: 'hand', name: 'Handwriting' },
  { id: 'mono', name: 'Code and labels' },
] as const;
export type FontRole = (typeof FONT_ROLES)[number]['id'];

export const CUSTOM_PALETTE = 'custom';
export const MAX_RADIUS = 40;
export const BUTTON_STYLES = [
  { id: 'solid', name: 'Filled' },
  { id: 'offset', name: 'Offset shadow' },
] as const;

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

/**
 * A whole palette from the owner's few exact colours: the page, the text and the accent (and the cards, if given)
 * are kept exactly; the other shades are mixed from them and moved until they read (WCAG AA). Returns why not,
 * when the given colours themselves can't be read.
 */
export function derivePalette(c: ColorSet, id: string, name: string): Palette | string {
  if (!c?.bg || !c.text || !c.accent) return 'Add a page, a text and an accent color.';
  for (const [k, v] of Object.entries(c)) if (v !== undefined && !HEX.test(v)) return `The ${k === 'bg' ? 'page' : k === 'surface' ? 'card' : k} color must look like #A9744A.`;
  const bg = c.bg.toUpperCase();
  const text = c.text.toUpperCase();
  const scheme: Palette['scheme'] = luminance(bg) > 0.18 ? 'light' : 'dark';
  const bg2 = mix(bg, text, 0.05);
  const raised = (c.surface ?? mix(bg, scheme === 'light' ? '#FFFFFF' : text, scheme === 'light' ? 0.55 : 0.07)).toUpperCase();
  const pages = [bg, bg2, raised];
  if (pages.some((x) => contrast(text, x) < MIN_TEXT)) return `The text color ${text} is too hard to read on ${contrast(text, bg) < MIN_TEXT ? `the page color ${bg}` : `the card color ${raised}`}.`;
  const shade = (t: number) => nearestReadable(mix(text, bg, t), pages, MIN_TEXT) ?? text;
  const p: Palette = {
    id,
    name,
    scheme,
    bg,
    bg2,
    raised,
    text,
    strong: mix(text, scheme === 'light' ? '#000000' : '#FFFFFF', 0.4),
    muted: shade(0.25),
    subtle: shade(0.32),
    error: nearestReadable(scheme === 'light' ? '#A3352B' : '#F08A7E', pages, MIN_TEXT) ?? text,
    warn: nearestReadable(scheme === 'light' ? '#735000' : '#E2B866', pages, MIN_TEXT) ?? text,
    border: mix(bg, text, 0.13),
    borderStrong: mix(bg, text, 0.24),
    accent: c.accent.toUpperCase(),
    accentHover: '',
    btnText: '',
  };
  const a = accentColors(p, c.accent);
  if (!a) {
    const near = suggestAccent(p, c.accent);
    return `The accent ${c.accent.toUpperCase()} would make buttons or links hard to read on ${bg}.${near ? ` ${near} is close and passes.` : ''}`;
  }
  return { ...p, accentHover: a.accentHover, btnText: a.btnText };
}

/** The colours a look shows: its day palette, then its night one when it has a dark mode. */
export function themePalettes(t: Pick<SiteTheme, 'palette' | 'colors'>): Palette[] {
  if (t.palette === CUSTOM_PALETTE && t.colors) {
    const day = derivePalette(t.colors.light, 'custom', 'Your own colors');
    if (typeof day !== 'string') {
      const night = t.colors.dark ? derivePalette(t.colors.dark, 'custom-dark', 'Your own colors, night') : null;
      return night && typeof night !== 'string' ? [day, night] : [day];
    }
  }
  return schemesOf(paletteOf(t.palette));
}

function colorSet(v: unknown): ColorSet | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const pick = (k: string) => (typeof o[k] === 'string' ? (o[k] as string).trim() : undefined);
  const set: ColorSet = { bg: pick('bg') ?? '', text: pick('text') ?? '', accent: pick('accent') ?? '' };
  const surface = pick('surface');
  if (surface) set.surface = surface;
  return set;
}

export function validateTheme(body: unknown): { ok: true; value: SiteTheme } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const extras = fineTuning(b);
  if (typeof extras === 'string') return { ok: false, error: extras };
  if (b.palette === CUSTOM_PALETTE) {
    const raw = (b.colors && typeof b.colors === 'object' ? b.colors : {}) as Record<string, unknown>;
    const light = colorSet(raw.light);
    if (!light) return { ok: false, error: 'Add your page, text and accent colors.' };
    const day = derivePalette(light, 'custom', 'Your own colors');
    if (typeof day === 'string') return { ok: false, error: day };
    const colors: NonNullable<SiteTheme['colors']> = { light: { ...light, bg: day.bg, text: day.text, accent: day.accent, ...(light.surface ? { surface: day.raised } : {}) } };
    if (raw.dark != null) {
      const dark = colorSet(raw.dark);
      if (!dark) return { ok: false, error: 'Add your night page, text and accent colors, or turn night colors off.' };
      const night = derivePalette(dark, 'custom-dark', 'Your own colors, night');
      if (typeof night === 'string') return { ok: false, error: `Night colors: ${night}` };
      colors.dark = { ...dark, bg: night.bg, text: night.text, accent: night.accent, ...(dark.surface ? { surface: night.raised } : {}) };
    }
    const fonts = PAIRINGS.find((f) => f.id === b.fonts);
    if (!fonts) return { ok: false, error: 'Pick one of the font pairings.' };
    const buttons = SHAPES.find((s) => s.id === b.buttons);
    if (!buttons) return { ok: false, error: 'Pick a button shape.' };
    return { ok: true, value: withExtras({ palette: CUSTOM_PALETTE, accent: null, fonts: fonts.id, buttons: buttons.id, colors }, extras, !!colors.dark) };
  }
  const palette = PALETTES.find((p) => p.id === b.palette);
  if (!palette) return { ok: false, error: 'Pick one of the color palettes.' };
  const fonts = PAIRINGS.find((f) => f.id === b.fonts);
  if (!fonts) return { ok: false, error: 'Pick one of the font pairings.' };
  const buttons = SHAPES.find((s) => s.id === b.buttons);
  if (!buttons) return { ok: false, error: 'Pick a button shape.' };
  let accent: string | null = null;
  if (b.accent != null && b.accent !== '') {
    if (typeof b.accent !== 'string' || !HEX.test(b.accent)) return { ok: false, error: 'The accent color must look like #A9744A.' };
    if (schemesOf(palette).some((p) => !accentColors(p, b.accent as string))) {
      const s = palette.dark ? null : suggestAccent(palette, b.accent);
      return { ok: false, error: `That accent would make buttons or links hard to read on ${palette.name}.${s ? ` ${s} is close and passes.` : ''}` };
    }
    accent = b.accent.toUpperCase();
  }
  return { ok: true, value: withExtras({ palette: palette.id, accent, fonts: fonts.id, buttons: buttons.id }, extras, !!palette.dark) };
}

type Extras = Pick<SiteTheme, 'radius' | 'buttonStyle' | 'toggle' | 'fontFiles'>;

/** Corner size, button style and the visitor switch: each optional, each checked. */
function fineTuning(b: Record<string, unknown>): Extras | string {
  const out: Extras = {};
  if (b.radius != null) {
    if (typeof b.radius !== 'number' || !Number.isInteger(b.radius) || b.radius < 0 || b.radius > MAX_RADIUS) return `Corners must be a whole number of pixels from 0 to ${MAX_RADIUS}.`;
    out.radius = b.radius;
  }
  if (b.buttonStyle != null) {
    if (!BUTTON_STYLES.some((x) => x.id === b.buttonStyle)) return 'Pick a button style.';
    if (b.buttonStyle !== 'solid') out.buttonStyle = b.buttonStyle as 'offset';
  }
  if (b.toggle != null && typeof b.toggle !== 'boolean') return 'The light and dark switch is on or off.';
  if (b.toggle === true) out.toggle = true;
  if (b.fontFiles != null) {
    if (typeof b.fontFiles !== 'object' || Array.isArray(b.fontFiles)) return 'Pick your own fonts from the list.';
    const files: NonNullable<SiteTheme['fontFiles']> = {};
    for (const [role, ref] of Object.entries(b.fontFiles as Record<string, unknown>)) {
      if (!FONT_ROLES.some((r) => r.id === role)) return 'Pick your own fonts from the list.';
      if (ref == null) continue;
      const f = checkFontRef(ref);
      if (!f) return 'One of the fonts isn’t one of this site’s fonts.';
      files[role as FontRole] = f;
    }
    if (Object.keys(files).length) out.fontFiles = files;
  }
  return out;
}

/** The look with its extras; the switch is kept only for colours that have a night mode. */
function withExtras(t: SiteTheme, x: Extras, hasNight: boolean): SiteTheme {
  return {
    ...t,
    ...(x.radius !== undefined ? { radius: x.radius } : {}),
    ...(x.buttonStyle ? { buttonStyle: x.buttonStyle } : {}),
    ...(x.toggle && hasNight ? { toggle: true } : {}),
    ...(x.fontFiles ? { fontFiles: x.fontFiles } : {}),
  };
}

/**
 * Whether two looks show the same: every part of the style (colours, accent, fonts, buttons, own colours, corners,
 * button style, the switch), each as checked. Comparing only some parts would make the editor drop a change to the
 * others as "no change".
 */
export function sameLook(a: SiteTheme, b: SiteTheme): boolean {
  const va = validateTheme(a);
  const vb = validateTheme(b);
  if (!va.ok || !vb.ok) return false;
  return JSON.stringify(va.value) === JSON.stringify(vb.value);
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
  const [day, night] = themePalettes(t);
  const f = PAIRINGS.find((x) => x.id === t.fonts) ?? PAIRINGS[0];
  const s = SHAPES.find((x) => x.id === t.buttons) ?? SHAPES[0];
  // A custom palette carries its accent in its colours; a named one may take the owner's own.
  const accent = t.palette === CUSTOM_PALETTE ? null : t.accent;
  const vars = (pal: Palette) => Object.entries({ ...paletteVars(pal, accent, f, s, t), ...(photoTone ? photoToneVars(pal.scheme) : {}) }).map(([k, v]) => `${k}:${v}`).join(';');
  // The site's own fonts first: @font-face can't sit inside a rule.
  const faces = fontFaces(t);
  if (!night) return `${faces}${selector}{${vars(day)}}`;
  // Night colours (and everything that depends on light or dark) when the device asks for dark. With the
  // visitor switch (SiteThemeToggle), html[data-theme] wins over the device either way.
  if (!t.toggle && day.manualDark) return `${faces}${selector}{${vars(day)}}`;
  if (!t.toggle) return `${faces}${selector}{${vars(day)}}@media (prefers-color-scheme: dark){${selector}{${vars(night)}}}`;
  const device = day.manualDark ? '' : `@media (prefers-color-scheme: dark){${selector}:not([data-theme="light"]){${vars(night)}}}`;
  return `${faces}${selector}{${vars(day)}}${device}${selector}[data-theme="dark"]{${vars(night)}}`;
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

/** One @font-face per font file the style uses (checked names only, lib/font-files.ts). */
function fontFaces(t: Pick<SiteTheme, 'fontFiles'>): string {
  const seen = new Map<string, FontRef>();
  for (const ref of Object.values(t.fontFiles ?? {})) {
    const f = checkFontRef(ref);
    if (f && !seen.has(`${f.family}|${f.file}`)) seen.set(`${f.family}|${f.file}`, f);
  }
  return [...seen.values()].map(fontFaceCss).join('');
}

/** A role's own font, ahead of the stack it falls back to while it loads (or if it is gone). */
function ownFont(t: Pick<SiteTheme, 'fontFiles'>, role: FontRole, fallback: string): string | null {
  const f = checkFontRef(t.fontFiles?.[role]);
  return f ? `"${f.family}", ${fallback}` : null;
}

function paletteVars(p: Palette, accent: string | null, f: FontPairing, s: (typeof SHAPES)[number], t: Pick<SiteTheme, 'radius' | 'buttonStyle' | 'fontFiles'> = {}): Record<string, string> {
  const a = accentColors(p, accent) ?? accentColors(p, null)!;
  const light = p.scheme === 'light';
  const corner = t.radius !== undefined ? `${t.radius}px` : null;
  // Offset buttons: the text colour filled, a hard accent shadow that lifts on hover and presses in (globals.css .btn).
  const offset: Record<string, string> =
    t.buttonStyle === 'offset'
      ? {
          '--btn-bg': p.strong,
          '--btn-hover': p.text,
          '--btn-shadow': `4px 4px 0 ${a.accent}`,
          '--btn-shadow-hover': `6px 6px 0 ${a.accent}`,
          '--btn-shadow-active': `1px 1px 0 ${a.accent}`,
          '--btn-lift': 'translate(-2px, -2px)',
          '--btn-press': 'translate(2px, 2px)',
        }
      : {};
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
    '--btn-text': t.buttonStyle === 'offset' ? p.bg : a.btnText,
    '--font-display': ownFont(t, 'display', f.display) ?? f.display,
    '--font-ui': ownFont(t, 'ui', f.ui) ?? f.ui,
    ...(ownFont(t, 'hand', HAND_STACK) ? { '--font-hand': ownFont(t, 'hand', HAND_STACK)! } : {}),
    ...(ownFont(t, 'mono', MONO_STACK) ? { '--font-mono': ownFont(t, 'mono', MONO_STACK)! } : {}),
    '--radius-btn': corner ?? s.btn,
    '--radius-box': corner ?? s.box,
    // The logo is drawn in light strokes for the dark site; on a light palette it is shown dark.
    '--logo-filter': light ? 'invert(1) hue-rotate(180deg) brightness(0.9)' : 'none',
    // Menu colours are picked for any palette; text in them is kept light (dark palettes) or dark (light).
    '--season-lmin': light ? '0' : '0.66',
    '--season-lmax': light ? '0.5' : '1',
    ...offset,
  };
  return vars;
}

// ── Storage (D1 table site_theme, migration 0051). No row = the original look. ────────────────────
// The row's JSON is the look ({palette, accent, fonts, buttons}) plus, optionally, the site's custom CSS
// ({css}, lib/custom-css.ts). Each is saved without touching the other: a row with only css has no look of
// its own (the original look shows), and resetting the look keeps the CSS.

const TTL_MS = 15_000;
let cached: { theme: SiteTheme | null; css: string; at: number } | null = null;

export function resetThemeCache() {
  cached = null;
}

async function readRow(db: D1Database): Promise<Record<string, unknown> | null> {
  const row = await db.prepare('SELECT data FROM site_theme WHERE id = 1').first<{ data: string }>();
  if (!row) return null;
  const v = JSON.parse(row.data) as unknown;
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

async function load(db: D1Database, now: number) {
  if (cached && now - cached.at < TTL_MS) return cached;
  let theme: SiteTheme | null = null;
  let css = '';
  try {
    const data = await readRow(db);
    if (data) {
      const v = validateTheme(data);
      theme = v.ok ? v.value : null;
      css = typeof data.css === 'string' ? data.css : '';
    }
  } catch (err) {
    console.error('[theme] read failed; showing the original look', err);
  }
  cached = { theme, css, at: now };
  return cached;
}

export async function getSiteTheme(db: D1Database, now = Date.now()): Promise<SiteTheme | null> {
  return (await load(db, now)).theme;
}

/** The site's custom CSS as stored (check it again before showing it: lib/custom-css.ts customCssForStyle). */
export async function getSiteCss(db: D1Database, now = Date.now()): Promise<string> {
  return (await load(db, now)).css;
}

async function writeRow(db: D1Database, data: Record<string, unknown>): Promise<void> {
  if (Object.keys(data).length === 0) await db.prepare('DELETE FROM site_theme WHERE id = 1').run();
  else
    await db
      .prepare(`INSERT INTO site_theme (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
      .bind(JSON.stringify(data))
      .run();
  resetThemeCache();
}

/** Saves the look (null: back to the original look). The custom CSS stays as it is. */
export async function saveSiteTheme(db: D1Database, t: SiteTheme | null): Promise<void> {
  const old = await readRow(db).catch(() => null);
  const css = typeof old?.css === 'string' && old.css ? { css: old.css } : {};
  await writeRow(db, t ? { ...t, ...css } : css);
}

/** Saves the custom CSS (already checked; '' removes it). The look stays as it is. */
export async function saveSiteCss(db: D1Database, css: string): Promise<void> {
  const old = (await readRow(db).catch(() => null)) ?? {};
  const rest = Object.fromEntries(Object.entries(old).filter(([k]) => k !== 'css'));
  await writeRow(db, css ? { ...rest, css } : rest);
}

/**
 * Every site's admin and editor (app/(admin)/admin/layout.tsx, decided 2026-12-06): publiSH's own look,
 * Left Hand Dev's colours light or dark with the device, with soft corners for a dense tool.
 */
export const ADMIN_THEME: SiteTheme = { palette: 'lhd', accent: null, fonts: 'lhd', buttons: 'soft' };
