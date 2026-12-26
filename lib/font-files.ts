// A site's own fonts (Admin → Pages → Site style → Your own fonts, decided 2026-12-11: "upload any font"). A file is
// taken only when its first bytes say it is a web font, WOFF2 or WOFF (never by its name or the type the browser
// claims; a .ttf or .otf is turned away with a way forward), it is kept
// in the site's own storage and served from this site (/api/fonts/…), so the page's font-src 'self' is unchanged.
//
// Relative imports only: lib/site-theme.ts (read by the Worker entry's layout) uses fontFaceCss.

export const MAX_FONT_BYTES = 2 * 1024 * 1024;
export const MAX_FONTS = 12;
export const FONT_PREFIX = 'fonts/';

export type FontFormat = 'woff2' | 'woff' | 'truetype' | 'opentype';
/** The formats a site may keep: the web's own (decided 2026-12-11). TrueType and OpenType are recognised, to say so. */
export type WebFontFormat = 'woff2' | 'woff';
export const FONT_TYPES: Record<WebFontFormat, { ext: string; contentType: string }> = {
  woff2: { ext: 'woff2', contentType: 'font/woff2' },
  woff: { ext: 'woff', contentType: 'font/woff' },
};
export const isWebFont = (f: FontFormat | null): f is WebFontFormat => f === 'woff2' || f === 'woff';

/** What the file is, from its first four bytes: WOFF2, WOFF, TrueType or OpenType (CFF), or null for anything else. */
export function sniffFont(bytes: Uint8Array): FontFormat | null {
  if (bytes.length < 12) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'OTTO') return 'opentype';
  if (tag === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return 'truetype';
  return null;
}

/** WOFF2's known table tags by index (the WOFF2 spec, "Known Table Tags"). 47 is fvar. */
const WOFF2_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

/**
 * The font's table tags, read from its table directory (no decompression needed in either format), or null when the
 * directory doesn't hold together: a declared length that isn't the file's, more tables than the bytes can hold, or
 * an entry or table that runs past the end. A file that only starts like a font is not read as one.
 */
export function fontTables(bytes: Uint8Array): string[] | null {
  const f = sniffFont(bytes);
  if (!f) return null;
  const len = bytes.length;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tags: string[] = [];
  const tag4 = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  try {
    if (f === 'woff2') {
      // Header: 48 bytes; its length field is the whole file. Each entry is at least 2 bytes (flags, a 1-byte length).
      if (len < 48 || v.getUint32(8) !== len) return null;
      const n = v.getUint16(12);
      if (n === 0 || n > (len - 48) / 2) return null;
      let at = 48;
      const base128 = () => {
        let out = 0;
        for (let i = 0; i < 5; i++) {
          if (at >= len) throw new Error('past the end');
          const b = bytes[at++];
          out = out * 128 + (b & 0x7f);
          if (!(b & 0x80)) return out;
        }
        throw new Error('bad UIntBase128');
      };
      for (let i = 0; i < n; i++) {
        if (at >= len) return null;
        const flags = bytes[at++];
        const known = flags & 0x3f;
        if (known === 63 && at + 4 > len) return null;
        const t = known === 63 ? tag4(at) : WOFF2_TAGS[known];
        if (known === 63) at += 4;
        base128();
        // A transformed table also carries its transformed length: glyf/loca when version 0, any other when not 0.
        const version = flags >> 6;
        if ((t === 'glyf' || t === 'loca') === (version === 0)) base128();
        tags.push(t);
      }
      // The compressed tables follow the directory and must fit in the file.
      if (at + v.getUint32(20) > len) return null;
    } else if (f === 'woff') {
      // Header: 44 bytes and the file's length; each entry 20 bytes: tag, offset, compressed length, …
      if (len < 44 || v.getUint32(8) !== len) return null;
      const n = v.getUint16(12);
      if (n === 0 || 44 + n * 20 > len) return null;
      for (let i = 0; i < n; i++) {
        const e = 44 + i * 20;
        if (v.getUint32(e + 4) + v.getUint32(e + 8) > len) return null;
        tags.push(tag4(e));
      }
    } else {
      // Header: 12 bytes; each entry 16 bytes: tag, checksum, offset, length.
      const n = v.getUint16(4);
      if (n === 0 || 12 + n * 16 > len) return null;
      for (let i = 0; i < n; i++) {
        const e = 12 + i * 16;
        if (v.getUint32(e + 8) + v.getUint32(e + 12) > len) return null;
        tags.push(tag4(e));
      }
    }
  } catch {
    return null;
  }
  return tags;
}

/** A variable font (it has axes): drawn at every weight. Otherwise one weight, and the browser makes bold itself. */
export const isVariableFont = (bytes: Uint8Array) => !!fontTables(bytes)?.includes('fvar');

/** A stored font's file name: random letters and its format's extension. */
export const FONT_FILE = /^[a-z0-9]{12,40}\.(woff2|woff)$/;
export const formatOfFile = (file: string): WebFontFormat | null => (file.endsWith('.woff2') ? 'woff2' : file.endsWith('.woff') ? 'woff' : null);

/** The name the owner gives a font, as it goes in CSS: letters, digits, spaces and hyphens, 1 to 40 of them. */
export function cleanFamily(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/\s+/g, ' ');
  return /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/.test(s) ? s : null;
}

export interface FontRef {
  file: string;
  family: string;
  variable?: boolean;
}

/** A font as the site style stores it, checked: a known file name, a clean family name. */
export function checkFontRef(v: unknown): FontRef | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const family = cleanFamily(o.family);
  if (typeof o.file !== 'string' || !FONT_FILE.test(o.file) || !family) return null;
  return { file: o.file, family, ...(o.variable === true ? { variable: true } : {}) };
}

/** The @font-face for a stored font (only checked file and family names reach it). */
export function fontFaceCss(f: FontRef): string {
  const fmt = formatOfFile(f.file) ?? 'woff2';
  // A variable font may have a width axis: declaring the whole range lets font-stretch (e.g. 90%) use it. A font without
  // one is drawn at its own width either way.
  return `@font-face{font-family:"${f.family}";src:url(/api/fonts/${f.file}) format("${fmt}");font-weight:${f.variable ? '1 1000' : '400'};${f.variable ? 'font-stretch:50% 200%;' : ''}font-display:swap}`;
}
