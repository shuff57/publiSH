// Takes the hidden details out of a photo before it is kept: where it was taken (GPS), the camera, the time, names and
// comments. A buyer's photo from a phone can carry their home's location; a review photo is shown to everyone.
//
// Done on the bytes, so it never depends on the photo being re-encoded (lib/photo-copy.ts keeps the original when it
// can't make a smaller copy, and the browser's copy is skipped for small files). Only what draws the picture is kept,
// by a keep-list, so a block nobody thought of (a new maker's note, C2PA, a private chunk) never slips through:
//   JPEG  every marker is walked, between progressive scans too. Kept: SOFn, DHT, DAC, DQT, DRI and the scans; APP0 as
//         its 14-byte JFIF header only (never its thumbnail; JFXX goes), APP2 only as the colour profile (never MPF,
//         which carries extra images with their own Exif), APP14 only as Adobe's colour note. Everything else goes. A
//         restart marker outside scan data is refused. It ends at the image's own end: what follows (a Motion Photo's
//         video, MPF images) is dropped.
//   PNG   keeps IHDR, PLTE, IDAT, IEND, tRNS, iCCP, gAMA, cHRM, sRGB and pHYs; it must start with IHDR.
//   WebP  keeps VP8, VP8L, VP8X, ALPH, ANIM, ANMF and ICCP; inside each animation frame, only ALPH, VP8 and VP8L, and
//         each frame must hold a picture. It must start with VP8, VP8L or VP8X and hold a picture; VP8X's flags are set
//         to match what is left.
// A file that doesn't parse cleanly gives null: it is refused, never kept with its details. Memory stays bounded by the
// file's own size: one output buffer, written once, and a cap on how many blocks a file may have (a crafted file of
// millions of tiny blocks is refused, not walked). Runs in the Worker and the browser alike: no imports.

import type { PhotoType } from './etsy-import';

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'iCCP', 'gAMA', 'cHRM', 'sRGB', 'pHYs']);
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const FRAME_KEEP = new Set(['ALPH', 'VP8 ', 'VP8L']);
/** The most blocks one file may have. A real photo has a few dozen at most. */
export const JPEG_MAX_SEGMENTS = 1000;
export const WEBP_MAX_CHUNKS = 1000;
export const PNG_MAX_CHUNKS = 5000;
const ascii = (b: Uint8Array, from: number, s: string) => [...s].every((c, k) => b[from + k] === c.charCodeAt(0));

/** The cleaned file, written once into one buffer the size of the original (it only ever gets smaller). */
class Out {
  buf: Uint8Array;
  n = 0;
  constructor(cap: number) {
    this.buf = new Uint8Array(cap);
  }
  /** Copies b[from, to); false when it would not fit (never, for a file that only loses blocks). */
  put(b: Uint8Array, from: number, to: number): boolean {
    if (to < from || this.n + (to - from) > this.buf.length) return false;
    this.buf.set(b.subarray(from, to), this.n);
    this.n += to - from;
    return true;
  }
  bytes(...v: number[]): boolean {
    if (this.n + v.length > this.buf.length) return false;
    this.buf.set(v, this.n);
    this.n += v.length;
    return true;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

/** Markers that draw the picture: SOF0-3, 5-7, 9-11, 13-15, DHT, DAC, DQT, DRI. (SOS, EOI and three APPs are handled apart.) */
const JPEG_KEEP = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf, 0xc4, 0xcc, 0xdb, 0xdd]);
/** APP0's JFIF header without its thumbnail: identifier, version, units, densities (14 bytes of data). */
const JFIF_HEADER = 14;

export function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = new Out(b.length);
  out.put(b, 0, 2);
  let scanned = false;
  let segments = 0;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes before a marker.
    let m = i + 1;
    while (m < b.length && b[m] === 0xff) m++;
    if (m >= b.length) return null;
    const marker = b[m];
    if (++segments > JPEG_MAX_SEGMENTS) return null;
    // The image's own end: anything after it (a video, extra images) is left behind.
    if (marker === 0xd9) {
      if (!scanned) return null;
      out.bytes(0xff, 0xd9);
      return out.done();
    }
    // No other marker without a length belongs here: restarts live only inside scan data (handled there).
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x00) return null;
    if (m + 2 >= b.length) return null;
    const len = (b[m + 1] << 8) | b[m + 2];
    const end = m + 1 + len;
    if (len < 2 || end > b.length) return null;
    const data = m + 3;
    if (marker === 0xda) {
      // A scan: its header, then its data up to the next real marker (0xFF00 is a stuffed byte, RSTn sit inside it).
      let j = end;
      while (j < b.length) {
        if (b[j] === 0xff) {
          const n = b[j + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) {
            j += 2;
            continue;
          }
          if (n !== 0xff) break;
        }
        j++;
      }
      if (j >= b.length) return null; // the data never ends
      if (!out.put(b, i, j)) return null;
      scanned = true;
      i = j;
      continue;
    }
    if (marker === 0xe0 && ascii(b, data, 'JFIF\0') && len >= 2 + JFIF_HEADER) {
      // The JFIF header alone, with no thumbnail (its two size bytes set to 0).
      if (!out.bytes(0xff, 0xe0, 0x00, 2 + JFIF_HEADER) || !out.put(b, data, data + JFIF_HEADER - 2) || !out.bytes(0, 0)) return null;
    } else if ((marker === 0xe2 && ascii(b, data, 'ICC_PROFILE\0')) || (marker === 0xee && ascii(b, data, 'Adobe')) || JPEG_KEEP.has(marker)) {
      if (!out.put(b, i, end)) return null;
    }
    // Anything else (other APPn, JFXX, comments, JPGn, DNL, reserved markers) is left out.
    i = end;
  }
  return null; // never reached the image's end
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function stripPng(b: Uint8Array): Uint8Array | null {
  if (b.length < 8 || PNG_SIG.some((v, k) => b[k] !== v)) return null;
  const out = new Out(b.length);
  out.put(b, 0, 8);
  let chunks = 0;
  let i = 8;
  while (i + 12 <= b.length) {
    if (++chunks > PNG_MAX_CHUNKS) return null;
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const end = i + 12 + len;
    if (end > b.length) return null;
    if (i === 8 && type !== 'IHDR') return null;
    if (PNG_KEEP.has(type) && !out.put(b, i, end)) return null;
    i = end;
    if (type === 'IEND') return out.done();
  }
  return null; // no IEND
}

const fourcc = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/** A picture chunk big enough to hold its own header (VP8: a 10-byte frame tag and start code; VP8L: 5 bytes). */
const pictureSize = (type: string, size: number) => (type === 'VP8 ' && size >= 10) || (type === 'VP8L' && size >= 5);

/** The ANMF frame header: position, size, duration, flags. Sub-chunks follow it. */
const ANMF_HEADER = 16;

export function stripWebp(b: Uint8Array): Uint8Array | null {
  if (b.length < 20 || fourcc(b, 0) !== 'RIFF' || fourcc(b, 8) !== 'WEBP') return null;
  if (!['VP8 ', 'VP8L', 'VP8X'].includes(fourcc(b, 12))) return null; // a picture first, never a stray chunk
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length) return null;
  const out = new Out(b.length);
  out.put(b, 0, 12); // RIFF, its size (set at the end), WEBP
  const kept = new Set<string>();
  let vp8xAt = -1;
  let chunks = 0;
  let picture = false;
  let i = 12;
  while (i + 8 <= riffEnd) {
    if (++chunks > WEBP_MAX_CHUNKS) return null;
    const type = fourcc(b, i);
    const size = u32le(b, i + 4);
    const dataEnd = i + 8 + size;
    const end = dataEnd + (size & 1);
    if (dataEnd > riffEnd) return null;
    if (type === 'ANMF') {
      // A frame: its header, then only the sub-chunks that draw it, and it must draw something.
      if (size < ANMF_HEADER) return null;
      const at = out.n;
      if (!out.put(b, i, i + 8 + ANMF_HEADER)) return null; // its size is fixed below
      let framed = false;
      let k = i + 8 + ANMF_HEADER;
      while (k + 8 <= dataEnd) {
        if (++chunks > WEBP_MAX_CHUNKS) return null;
        const sub = fourcc(b, k);
        const subSize = u32le(b, k + 4);
        const subEnd = k + 8 + subSize + (subSize & 1);
        if (k + 8 + subSize > dataEnd) return null;
        if (FRAME_KEEP.has(sub)) {
          if (!out.put(b, k, Math.min(subEnd, dataEnd))) return null;
          if (sub !== 'ALPH' && pictureSize(sub, subSize)) framed = true;
        }
        k = subEnd;
      }
      if (!framed) return null; // a frame with no picture
      const frameSize = out.n - at - 8;
      out.buf.set(le32(frameSize), at + 4);
      if (frameSize & 1 && !out.bytes(0)) return null;
      kept.add(type);
      picture = true;
    } else if (WEBP_KEEP.has(type)) {
      if (type === 'VP8X') {
        if (size < 10) return null;
        vp8xAt = out.n;
      }
      if (!out.put(b, i, Math.min(end, riffEnd))) return null;
      kept.add(type);
      if (pictureSize(type, size)) picture = true;
    }
    i = end;
  }
  if (!picture) return null; // no picture in it
  // VP8X says which extra chunks follow: never EXIF (bit 3) or XMP (bit 2); ICC (bit 5) only if kept.
  if (vp8xAt >= 0) out.buf[vp8xAt + 8] = out.buf[vp8xAt + 8] & ~0x0c & ~(kept.has('ICCP') ? 0 : 0x20) & 0xff;
  out.buf.set(le32(out.n - 8), 4);
  return out.done();
}

/** The photo without its hidden details, or null when it can't be read cleanly (refuse it). */
export function stripMetadata(bytes: Uint8Array, type: PhotoType): Uint8Array | null {
  if (type === 'image/jpeg') return stripJpeg(bytes);
  if (type === 'image/png') return stripPng(bytes);
  if (type === 'image/webp') return stripWebp(bytes);
  return null;
}
