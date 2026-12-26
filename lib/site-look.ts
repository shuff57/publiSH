// A new site's starting look (lib/site-theme.ts), saved when the site is made (scripts/new-site.mjs,
// scripts/provision-site.ts) so it never opens in the platform's fallback look. Decided 2026-12-11:
//   - a site moving from an old website inherits that site's style, as exactly as publiSH can show it (the owner:
//     "rebuild it as exactly as you can"): its CSS is read (readStyle) and its own colours by day and night, its
//     button corners, offset buttons and Light / Dark switch are kept; the nearest font pairing is picked; only
//     colours that can't be read fall back to the nearest built-in palette. A reason is given for each;
//   - with no old site, it takes the look of the template chosen for it (templateLook);
//   - either way the owner can change it any time in Admin → Pages → Site style.
// No network here: scripts/site-look.ts fetches the old site and hands the text in.
//
// Relative imports only: the scripts run this under tsx.
import { HEX, luminance, parseHex, toHex } from './color';
import { CUSTOM_PALETTE, MAX_RADIUS, PAIRINGS, PALETTES, SHAPES, accentColors, paletteOf, suggestAccent, validateTheme, type ColorSet, type Palette, type SiteTheme } from './site-theme';
import { DESIGNED } from '../components/site-sections/templates-designed';

/** Simple templates have no look of their own (components/site-sections/templates.ts): the one each starts with. */
export const SIMPLE_LOOKS: Record<string, SiteTheme> = {
  shop: { palette: 'ivory', accent: null, fonts: 'classic', buttons: 'soft' },
  studio: { palette: 'paper', accent: null, fonts: 'modern', buttons: 'square' },
  portfolio: { palette: 'paper', accent: null, fonts: 'modern', buttons: 'square' },
  local: { palette: 'sage', accent: null, fonts: 'classic', buttons: 'soft' },
  soon: { palette: 'cobalt', accent: null, fonts: 'bold', buttons: 'pill' },
};

/** The look a template starts a site with: a designed template's own, or a simple one's from SIMPLE_LOOKS. */
export function templateLook(template: string): SiteTheme | null {
  const d = DESIGNED.find((t) => t.key === template);
  if (d) return { ...d.look };
  return SIMPLE_LOOKS[template] ? { ...SIMPLE_LOOKS[template] } : null;
}

/** "palette,fonts,buttons[,accent]" (--look), checked like Admin → Site style. */
export function parseLookSpec(spec: string): { ok: true; value: SiteTheme } | { ok: false; error: string } {
  const [palette, fonts, buttons, accent] = spec.split(',').map((s) => s.trim());
  const v = validateTheme({ palette, fonts, buttons, accent: accent || null });
  if (!v.ok) {
    const lists = `palettes: ${PALETTES.map((p) => p.id).join(' ')}; fonts: ${PAIRINGS.map((f) => f.id).join(' ')}; buttons: ${SHAPES.map((s) => s.id).join(' ')}`;
    return { ok: false, error: `--look ${spec}: ${v.error} (${lists})` };
  }
  return v;
}

/** The SQL that saves a site's look: the same row Admin → Site style writes (saveSiteTheme, migration 0051). */
export function lookSql(t: SiteTheme): string {
  const v = validateTheme(t);
  if (!v.ok) throw new Error(v.error);
  const json = JSON.stringify(v.value).replace(/'/g, "''");
  return `INSERT INTO site_theme (id, data, updated_at) VALUES (1, '${json}', CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP;`;
}

// ── Reading an old site's CSS ────────────────────────────────────────────────────────────────────

interface Rule {
  selector: string;
  decls: Record<string, string>;
  /** Inside @media (prefers-color-scheme: dark), or a selector that only applies in a dark mode. */
  dark: boolean;
}

const DARK_SELECTOR = /\[data-(?:theme|mode|color-scheme|bs-theme)=["']?dark["']?\]|\.dark\b|\.theme-dark\b|\.dark-mode\b/i;

/** Splits CSS into rules, keeping track of dark-mode @media blocks. Good enough for reading colours and fonts. */
export function parseCss(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const walk = (text: string, dark: boolean) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      // Statements before a block (an @import, @charset, a stray `;`) end at the head's last `;`.
      const rawHead = text.slice(i, open);
      const head = rawHead.slice(rawHead.lastIndexOf(';') + 1).trim();
      // The matching brace, counting nested blocks.
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      const at = /^@([a-z-]+)/i.exec(head)?.[1]?.toLowerCase();
      if (at === 'media' || at === 'supports' || at === 'layer' || at === 'container') {
        walk(body, dark || /prefers-color-scheme\s*:\s*dark/i.test(head));
      } else if (!at) {
        const decls: Record<string, string> = {};
        for (const d of body.split(';')) {
          const c = d.indexOf(':');
          if (c > 0) decls[d.slice(0, c).trim().toLowerCase()] = d.slice(c + 1).trim().replace(/\s*!important$/i, '');
        }
        rules.push({ selector: head, decls, dark: dark || DARK_SELECTOR.test(head) });
      }
      i = j;
    }
  };
  walk(src, false);
  return rules;
}

const NAMED: Record<string, string> = { white: '#FFFFFF', black: '#000000', transparent: '' };

/** A colour as #RRGGBB with its alpha (0 to 1), or null for anything that isn't one plain colour. */
export function parseColor(raw: string): { hex: string; alpha: number } | null {
  const v = raw.trim().toLowerCase();
  if (v in NAMED) return NAMED[v] ? { hex: NAMED[v], alpha: 1 } : null;
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return { hex: `#${h.slice(0, 6).toUpperCase()}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { hex: toHex([+m[1], +m[2], +m[3]]), alpha: a };
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    const [h, s, l] = [+m[1] / 360, +m[2] / 100, +m[3] / 100];
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { hex: toHex([f(0), f(8), f(4)]), alpha: a };
  }
  return null;
}

/** Replaces var(--x, fallback) with the variable's value, a few levels deep. */
function resolveVars(value: string, vars: Record<string, string>, depth = 0): string {
  if (depth > 8 || !value.includes('var(')) return value;
  const out = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name: string, fb?: string) => vars[name] ?? fb?.trim() ?? '');
  return resolveVars(out, vars, depth + 1);
}

/** Saturation (0 to 1) of a hex colour, HSL style. */
function saturation(hex: string): number {
  const [r, g, b] = parseHex(hex)!.map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  return (max - min) / (1 - Math.abs(2 * l - 1));
}

/** Colour distance (RGB, weighted toward how eyes see it), 0 for the same colour. */
export function colorDistance(a: string, b: string): number {
  const x = parseHex(a)!;
  const y = parseHex(b)!;
  const rm = (x[0] + y[0]) / 2;
  const [dr, dg, db] = [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

const FONT_RULES: { test: RegExp; fonts: string }[] = [
  { test: /bricolage/i, fonts: 'lhd' },
  { test: /bebas|oswald|anton|league gothic|archivo black|condensed/i, fonts: 'poster' },
  { test: /playfair|didot|bodoni|libre caslon|fraunces/i, fonts: 'editorial' },
  { test: /dm serif|abril|rozha|yeseva|ultra\b/i, fonts: 'bold' },
  { test: /cormorant|garamond|crimson|lora|baskerville|merriweather|georgia|times|source serif|pt serif|spectral/i, fonts: 'classic' },
  { test: /grotesk|inter\b|helvetica|arial|roboto|montserrat|open sans|lato|poppins|nunito|work sans|manrope|dm sans|system-ui|sans-serif/i, fonts: 'modern' },
  { test: /serif/i, fonts: 'classic' },
];

export interface FoundStyle {
  bg: string | null;
  text: string | null;
  accent: string | null;
  /** The old site has a dark mode of its own (prefers-color-scheme or a dark-theme selector). */
  hasDark: boolean;
  headingFont: string | null;
  bodyFont: string | null;
  /** Button corner radius in px, or null when no button rule says. */
  buttonRadius: number | null;
  /** Cards and raised boxes (a --card / --surface style variable), or null. */
  surface?: string | null;
  /** The dark mode's own page, text, accent and card colours, when the CSS says them. */
  dark?: { bg: string; text: string; accent: string | null; surface: string | null } | null;
  /** Buttons with a hard offset shadow (no blur), like a printed stamp. */
  buttonShadow?: boolean;
  /** Dark mode switched by a class or attribute (a visitor switch), not only the device. */
  themeSwitch?: boolean;
}

const firstFamily = (v: string | undefined): string | null => {
  if (!v) return null;
  const f = v.split(',')[0]?.trim().replace(/^["']|["']$/g, '');
  return f || null;
};

const toPx = (v: string | undefined): number | null => {
  if (!v) return null;
  const m = /^([\d.]+)(px|rem|em|%)?/.exec(v.trim().split(/\s+/)[0]);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (m[2] === 'rem' || m[2] === 'em') return n * 16;
  if (m[2] === '%') return n >= 50 ? 999 : n * 2;
  return n;
};

/** What an old site's CSS says about its colours, fonts and buttons (light mode first). */
export function readStyle(css: string): FoundStyle {
  const rules = parseCss(css);
  const isRoot = (s: string) => /(^|,)\s*(:root|html)\s*(,|$)/i.test(s);
  const light: Record<string, string> = {};
  let hasDark = false;
  for (const r of rules) {
    if (r.dark) {
      if (Object.keys(r.decls).some((k) => k.startsWith('--') || k === 'color' || k.startsWith('background'))) hasDark = true;
      continue;
    }
    if (isRoot(r.selector) || r.selector === '*' || /^:root/.test(r.selector)) for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--')) light[k] = v;
  }
  // Variables set elsewhere (on body, a wrapper) count too, after the root's.
  for (const r of rules) if (!r.dark) for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--') && !(k in light)) light[k] = v;
  const val = (v: string | undefined) => (v === undefined ? undefined : resolveVars(v, light));
  const colorOf = (v: string | undefined) => {
    const r = val(v);
    if (!r) return null;
    // A background shorthand: its colour is the plain colour word in it.
    for (const part of [r, ...r.split(/\s+(?![^(]*\))/)]) {
      const c = parseColor(part);
      if (c && c.alpha >= 0.9) return c.hex;
    }
    return null;
  };
  const pick = (selectors: RegExp, props: string[]) => {
    for (const r of rules) {
      if (r.dark || !selectors.test(r.selector)) continue;
      for (const p of props) {
        const c = colorOf(r.decls[p]);
        if (c) return c;
      }
    }
    return null;
  };
  const varNamed = (name: RegExp) => {
    for (const [k, v] of Object.entries(light)) if (name.test(k)) {
      const c = colorOf(v);
      if (c) return c;
    }
    return null;
  };
  const BODY = /(^|,)\s*(body|html|:root)\s*(,|$)/i;
  const bg = pick(BODY, ['background-color', 'background']) ?? varNamed(/^--(bg|background|paper|page|base)(-color)?$/i) ?? '#FFFFFF';
  const text = pick(BODY, ['color']) ?? varNamed(/^--(text|ink|fg|foreground|body|copy)(-color)?$/i) ?? (luminance(bg) > 0.4 ? '#1A1A1A' : '#F0F0F0');

  // The accent: the most-used strong colour (links, buttons, borders, shadows, outlines), not the page or its text.
  const counts = new Map<string, number>();
  const add = (hex: string, w: number) => counts.set(hex, (counts.get(hex) ?? 0) + w);
  const COLOR_PROPS = /^(color|background|background-color|border(-[a-z]+)*|outline(-color)?|box-shadow|text-decoration(-color)?|fill|stroke|accent-color|caret-color)$/;
  for (const r of rules) {
    if (r.dark) continue;
    const weight = /(^|[\s,>+~])(a|button|\.btn|\.button)\b|:hover|:focus/i.test(r.selector) ? 3 : 1;
    for (const [k, v] of Object.entries(r.decls)) {
      if (!COLOR_PROPS.test(k)) continue;
      const resolved = val(v) ?? '';
      for (const m of resolved.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g)) {
        const c = parseColor(m[0]);
        if (c && c.alpha >= 0.9) add(c.hex, weight);
      }
    }
  }
  for (const [k, v] of Object.entries(light)) if (/accent|primary|brand|link|highlight/i.test(k)) {
    const c = colorOf(v);
    if (c) add(c, 4);
  }
  let accent: string | null = null;
  let best = 0;
  for (const [hex, n] of counts) {
    if (saturation(hex) < 0.25 || colorDistance(hex, bg) < 60 || colorDistance(hex, text) < 60) continue;
    if (n > best) [accent, best] = [hex, n];
  }

  const fontOf = (sel: RegExp) => {
    for (const r of rules) if (!r.dark && sel.test(r.selector)) {
      const f = firstFamily(val(r.decls['font-family'] ?? (r.decls.font ? r.decls.font.split(/\s(?=["'a-z])/i).slice(-1)[0] : undefined)));
      if (f) return f;
    }
    return null;
  };
  const bodyFont = fontOf(BODY);
  const headingFont = fontOf(/(^|,)\s*h1\b/i) ?? fontOf(/(^|,)\s*h[1-3]\b/i) ?? bodyFont;

  let buttonRadius: number | null = null;
  for (const r of rules) {
    if (r.dark || !/(^|[\s,>+~])(button|\.btn|\.button|\.cta)\b|input\[type=["']?submit/i.test(r.selector)) continue;
    const px = toPx(val(r.decls['border-radius']));
    if (px !== null) {
      buttonRadius = px;
      break;
    }
  }
  const SURFACE = /^--(card|surface|raised|panel|sheet)(-bg|-color|-background)?$/i;
  const surface = varNamed(SURFACE);

  // The dark mode: the same rules read with its variables, or its own body rule.
  let dark: FoundStyle['dark'] = null;
  if (hasDark) {
    const darkVars: Record<string, string> = { ...light };
    for (const r of rules) if (r.dark) for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--')) darkVars[k] = v;
    const colorIn = (v: string | undefined) => {
      const res = v === undefined ? undefined : resolveVars(v, darkVars);
      if (!res) return null;
      for (const part of [res, ...res.split(/\s+(?![^(]*\))/)]) {
        const c = parseColor(part);
        if (c && c.alpha >= 0.9) return c.hex;
      }
      return null;
    };
    // The page itself in dark mode: ":root[data-theme=dark]", "html.dark", "body" inside @media (dark)… but never a
    // rule for something on the page (":root[data-theme=dark] .stamp").
    const PAGE_ONLY = /^(:root|html|body)$/i;
    const isPage = (sel: string) =>
      sel.split(',').some((one) => PAGE_ONLY.test(one.replace(/\[data-(?:theme|mode|color-scheme|bs-theme)=["']?dark["']?\]|\.(?:dark|theme-dark|dark-mode)\b/gi, '').trim()));
    const darkPick = (props: string[]) => {
      for (const want of [true, false]) {
        for (const r of rules) {
          if (r.dark !== want || !isPage(r.selector)) continue;
          for (const p of props) {
            const c = colorIn(r.decls[p]);
            if (c) return c;
          }
        }
      }
      return null;
    };
    const dBg = darkPick(['background-color', 'background']);
    const dText = darkPick(['color']);
    // The accent's own variable, read with the dark values.
    const accentVar = accent ? Object.keys(light).find((k) => colorOf(light[k]) === accent) : undefined;
    const dAccent = accentVar ? colorIn(darkVars[accentVar]) : null;
    const dSurfaceVar = Object.keys(darkVars).find((k) => SURFACE.test(k));
    const dSurface = dSurfaceVar ? colorIn(darkVars[dSurfaceVar]) : null;
    if (dBg && dText && dBg !== bg) dark = { bg: dBg, text: dText, accent: dAccent, surface: dSurface };
  }

  let buttonShadow = false;
  for (const r of rules) {
    if (r.dark || !/(^|[\s,>+~])(button|\.btn|\.button|\.cta)\b/i.test(r.selector) || /:hover|:active|:focus/i.test(r.selector)) continue;
    const sh = val(r.decls['box-shadow']) ?? '';
    const m = /(-?[\d.]+)px\s+(-?[\d.]+)px\s+0(px)?\s/.exec(sh + ' ');
    if (m && (parseFloat(m[1]) !== 0 || parseFloat(m[2]) !== 0)) buttonShadow = true;
  }
  const themeSwitch = rules.some((r) => /\[data-(?:theme|mode|color-scheme|bs-theme)=["']?dark["']?\]|\.dark\b|\.theme-dark\b|\.dark-mode\b/i.test(r.selector));
  return { bg, text, accent, hasDark, headingFont, bodyFont, buttonRadius, surface, dark, buttonShadow, themeSwitch };
}

export interface PickedLook {
  theme: SiteTheme;
  /** One line per choice, saying what was found and why it was picked. */
  reasons: string[];
}

/**
 * The old site's look in publiSH: its exact colours (by day, and by night when it has a dark mode), its exact
 * button corners, its offset buttons and its Light / Dark switch, with the nearest font pairing. When its own
 * colours can't be read (WCAG AA), the nearest built-in palette instead. Always valid (validateTheme passes).
 */
export function lookFromStyle(found: FoundStyle): PickedLook {
  const exact = exactLook(found);
  if (exact) return exact;
  return nearestLook(found);
}

function fontAndShape(found: FoundStyle, reasons: string[]) {
  const family = found.headingFont ?? found.bodyFont;
  const rule = family ? FONT_RULES.find((r) => r.test.test(family)) : undefined;
  const fonts = rule?.fonts ?? 'modern';
  reasons.push(`Fonts: ${family ? `"${family}"` : 'none named'} → "${PAIRINGS.find((f) => f.id === fonts)!.name}" (${fonts})${rule ? '' : ', the plainest pairing'}.`);
  const r = found.buttonRadius;
  const buttons = r === null ? 'soft' : r <= 3 ? 'square' : r < 12 ? 'soft' : 'pill';
  return { fonts, buttons, r };
}

function exactLook(found: FoundStyle): PickedLook | null {
  if (!found.bg || !found.text || !found.accent) return null;
  const light: ColorSet = { bg: found.bg, text: found.text, accent: found.accent, ...(found.surface ? { surface: found.surface } : {}) };
  const d = found.dark;
  const dark: ColorSet | undefined = d?.accent ? { bg: d.bg, text: d.text, accent: d.accent, ...(d.surface ? { surface: d.surface } : {}) } : undefined;
  const reasons: string[] = [];
  const { fonts, buttons, r } = fontAndShape(found, reasons);
  const radius = r !== null && r < 999 ? Math.min(MAX_RADIUS, Math.round(r)) : undefined;
  const base = { palette: CUSTOM_PALETTE, accent: null, fonts, buttons, radius, buttonStyle: found.buttonShadow ? 'offset' : undefined };
  let v = validateTheme({ ...base, colors: dark ? { light, dark } : { light }, toggle: !!(dark && found.themeSwitch) });
  let nightNote = '';
  if (!v.ok && dark) {
    // Its night colours don't read: keep the day ones exactly, and say so.
    nightNote = ` Its night colors were left out: ${v.error}`;
    v = validateTheme({ ...base, colors: { light } });
  }
  if (!v.ok) return null;
  const t = v.value;
  reasons.unshift(
    `Colors: exactly the old site's, page ${light.bg}, text ${light.text}, accent ${light.accent}${light.surface ? `, cards ${light.surface}` : ''}` +
      (t.colors?.dark ? `; by night page ${t.colors.dark.bg}, text ${t.colors.dark.text}, accent ${t.colors.dark.accent}${t.toggle ? ', with a Light / Dark switch for visitors' : ''}.` : '.') +
      nightNote
  );
  reasons.push(`Buttons: ${t.radius !== undefined ? `corners exactly ${t.radius}px` : r === null ? 'no button corners found' : `corners ${Math.round(r)}px → ${buttons}`}${t.buttonStyle === 'offset' ? ', with the hard offset shadow' : ''}.`);
  return { theme: t, reasons };
}

function nearestLook(found: FoundStyle): PickedLook {
  const reasons: string[] = [];
  const bg = found.bg ?? '#FFFFFF';
  const text = found.text ?? (luminance(bg) > 0.4 ? '#1A1A1A' : '#F0F0F0');
  const scheme: Palette['scheme'] = luminance(bg) > 0.3 ? 'light' : 'dark';
  let palette = PALETTES[0];
  let score = Infinity;
  for (const p of PALETTES) {
    if (p.scheme !== scheme) continue;
    let s = 2 * colorDistance(p.bg, bg) + colorDistance(p.text, text) + (found.accent ? 0.75 * colorDistance(p.accent, found.accent) : 0);
    // A site with its own dark mode keeps one: prefer a palette that follows the device.
    if (found.hasDark && p.dark) s *= 0.7;
    if (!found.hasDark && p.dark) s *= 1.15;
    if (s < score) [palette, score] = [p, s];
  }
  reasons.push(`Colors: page ${bg}, text ${text}${found.hasDark ? ', with a dark mode of its own' : ''} → palette "${palette.name}" (${palette.id}), the closest ${scheme} one${palette.dark ? `, by night ${paletteOf(palette.dark).name}` : ''}.`);

  let accent: string | null = null;
  if (found.accent) {
    if (colorDistance(found.accent, palette.accent) < 40) {
      reasons.push(`Accent: ${found.accent}, already the palette's own (${palette.accent}).`);
    } else {
      const ok = [palette, ...(palette.dark ? [paletteOf(palette.dark)] : [])].every((p) => accentColors(p, found.accent!));
      const near = ok ? found.accent : palette.dark ? null : suggestAccent(palette, found.accent);
      accent = near && HEX.test(near) ? near.toUpperCase() : null;
      reasons.push(
        accent === found.accent.toUpperCase()
          ? `Accent: ${found.accent}, kept as the site's own accent.`
          : accent
            ? `Accent: ${found.accent} isn't readable as a button on this palette; ${accent} is the nearest that is.`
            : `Accent: ${found.accent} isn't readable as a button on this palette in every mode; the palette's ${palette.accent} is used.`
      );
    }
  } else reasons.push(`Accent: no strong color found; the palette's ${palette.accent} is used.`);

  const { fonts, buttons, r } = fontAndShape(found, reasons);
  reasons.push(`Buttons: ${r === null ? 'no button corners found' : `corners ${Math.round(r)}px`} → ${buttons}.`);

  const v = validateTheme({ palette: palette.id, accent, fonts, buttons });
  // validateTheme only refuses an accent here, and accentColors already passed it; keep the palette's if not.
  const theme = v.ok ? v.value : { palette: palette.id, accent: null, fonts, buttons };
  return { theme, reasons };
}

/** Colours and fonts the old site's look has that publiSH's style can't show (for the owner's notes). */
export function lookGaps(css: string): string[] {
  const out: string[] = [];
  const families = new Set<string>();
  for (const m of css.matchAll(/font-family\s*:\s*["']?([^;"',}]+)/gi)) families.add(m[1].trim());
  for (const m of css.matchAll(/--[\w-]+\s*:\s*["']([^"';,]+)["'][^;]*(?:cursive|monospace)/gi)) families.add(m[1].trim());
  // A family a pairing stands in for (not the bare "serif" catch-all, which matches any serif by name).
  const known = (f: string) => /var\(/.test(f) || FONT_RULES.slice(0, -1).some((r) => r.test.test(f)) || /^(inherit|initial|ui-|system|serif$|sans-serif$|monospace$|cursive$)/i.test(f);
  const other = [...families].filter((f) => !known(f));
  if (other.length) out.push(`Fonts publiSH doesn't offer: ${other.slice(0, 6).join(', ')}.`);
  // Hard offset shadows on buttons are carried over (buttonStyle 'offset'); on anything else they are not.
  if (/box-shadow\s*:\s*-?\d+px\s+-?\d+px\s+0\s/i.test(css.replace(/[^{}]*\b(button|\.btn|\.button|\.cta)\b[^{]*\{[^}]*\}/gi, ''))) out.push('Cards or other boxes with a hard offset shadow.');
  if (/background-image\s*:[^;]*linear-gradient[^;]*1px/i.test(css)) out.push('A ruled or grid page background.');
  if (/rotate\s*:|transform\s*:\s*rotate/i.test(css)) out.push('Tilted elements (badges, stamps).');
  return out;
}
