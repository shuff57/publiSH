// A small zip writer for site exports. Files are stored, not compressed (photos are already compressed
// and the JSON is small), and each file is held in memory one at a time, so a whole site never is.
// No dependencies, so it runs on the Worker. ZIP64 is not supported: a zip needs under 65,535 files
// and 4 GB, and `zipResponse` stops with an error rather than write a broken archive.

export interface ZipEntry {
  /** Path inside the zip, with forward slashes and no leading slash. */
  name: string;
  /** The bytes, or text (UTF-8), or a function that fetches them when the entry's turn comes. */
  body: string | Uint8Array | (() => Promise<Uint8Array | string | null>);
}

const enc = new TextEncoder();
const MAX_FILES = 0xfffe;
const MAX_BYTES = 0xfffffffe;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time, which is what zip stores (local time, two-second steps, 1980 on). */
function dosStamp(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getUTCFullYear());
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

function safeName(name: string): string {
  const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.split('/').some((p) => p === '..' || p === '')) throw new Error(`Bad zip entry name: ${name}`);
  return clean;
}

interface Written {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

function localHeader(w: Written, stamp: { time: number; date: number }): Uint8Array {
  const b = new Uint8Array(30 + w.nameBytes.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true); // version needed
  v.setUint16(6, 0x0800, true); // flags: names are UTF-8
  v.setUint16(8, 0, true); // method: stored
  v.setUint16(10, stamp.time, true);
  v.setUint16(12, stamp.date, true);
  v.setUint32(14, w.crc, true);
  v.setUint32(18, w.size, true);
  v.setUint32(22, w.size, true);
  v.setUint16(26, w.nameBytes.length, true);
  v.setUint16(28, 0, true); // no extra field
  b.set(w.nameBytes, 30);
  return b;
}

function centralHeader(w: Written, stamp: { time: number; date: number }): Uint8Array {
  const b = new Uint8Array(46 + w.nameBytes.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x02014b50, true);
  v.setUint16(4, 20, true); // made by
  v.setUint16(6, 20, true); // version needed
  v.setUint16(8, 0x0800, true);
  v.setUint16(10, 0, true);
  v.setUint16(12, stamp.time, true);
  v.setUint16(14, stamp.date, true);
  v.setUint32(16, w.crc, true);
  v.setUint32(20, w.size, true);
  v.setUint32(24, w.size, true);
  v.setUint16(28, w.nameBytes.length, true);
  // 30 extra length, 32 comment length, 34 disk, 36 internal attrs, 38 external attrs: all 0
  v.setUint32(42, w.offset, true);
  b.set(w.nameBytes, 46);
  return b;
}

function endRecord(count: number, cdSize: number, cdOffset: number): Uint8Array {
  const b = new Uint8Array(22);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, count, true);
  v.setUint16(10, count, true);
  v.setUint32(12, cdSize, true);
  v.setUint32(16, cdOffset, true);
  return b;
}

/**
 * A streaming `application/zip` body. Entries are read one at a time, in order. An entry whose function
 * returns null (a photo that is gone) is skipped and reported through `onSkip`.
 */
export function zipStream(
  entries: ZipEntry[],
  opts: { now?: Date; onSkip?: (name: string) => void } = {}
): ReadableStream<Uint8Array> {
  if (entries.length > MAX_FILES) throw new Error('Too many files for one zip');
  const stamp = dosStamp(opts.now ?? new Date());
  const written: Written[] = [];
  let next = 0;
  let offset = 0;
  let finished = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (next < entries.length) {
          const entry = entries[next++];
          const name = safeName(entry.name);
          const raw = typeof entry.body === 'function' ? await entry.body() : entry.body;
          if (raw === null) {
            opts.onSkip?.(name);
            continue;
          }
          const data = typeof raw === 'string' ? enc.encode(raw) : raw;
          if (offset + data.length + 1024 * 64 > MAX_BYTES) throw new Error('Export is too large for one zip');
          const w: Written = { nameBytes: enc.encode(name), crc: crc32(data), size: data.length, offset };
          const header = localHeader(w, stamp);
          written.push(w);
          offset += header.length + data.length;
          controller.enqueue(header);
          controller.enqueue(data);
          return; // one file per pull keeps memory to one file
        }
        if (!finished) {
          finished = true;
          const cdOffset = offset;
          let cdSize = 0;
          for (const w of written) {
            const rec = centralHeader(w, stamp);
            cdSize += rec.length;
            controller.enqueue(rec);
          }
          controller.enqueue(endRecord(written.length, cdSize, cdOffset));
        }
        controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
  });
}

export function zipResponse(entries: ZipEntry[], filename: string, opts: Parameters<typeof zipStream>[1] = {}): Response {
  return new Response(zipStream(entries, opts), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '-')}"`,
      'Cache-Control': 'no-store',
    },
  });
}
