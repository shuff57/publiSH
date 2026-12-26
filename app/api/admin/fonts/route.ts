import { getR2Bucket } from '@/lib/r2';
import { fail, guardWrite, ok } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { cleanFamily, FONT_FILE, FONT_PREFIX, FONT_TYPES, fontTables, isWebFont, MAX_FONT_BYTES, MAX_FONTS, sniffFont } from '@/lib/font-files';
import { bodyTooBig } from '@/lib/body-size';

// The site's own fonts (Admin → Pages → Site style → Your own fonts, lib/font-files.ts), kept in its own bucket.
//   GET                          the fonts: [{ file, family, variable, size }]
//   POST  form: file, family     add one (a WOFF2 or WOFF file by its own bytes, at most 2 MB, at most 12 fonts)
//   DELETE ?file=<file>          remove one (a style that still names it falls back to its pairing's font)
export interface StoredFont {
  file: string;
  family: string;
  variable: boolean;
  size: number;
}

async function listFonts(bucket: R2Bucket): Promise<StoredFont[]> {
  const out: StoredFont[] = [];
  let cursor: string | undefined;
  do {
    // `include` is in R2's list API; this project's older Workers types don't name it yet.
    const page = await bucket.list({ prefix: FONT_PREFIX, cursor, include: ['customMetadata'] } as R2ListOptions);
    for (const o of page.objects) {
      const file = o.key.slice(FONT_PREFIX.length);
      if (!FONT_FILE.test(file)) continue;
      out.push({ file, family: cleanFamily(o.customMetadata?.family) ?? 'Unnamed', variable: o.customMetadata?.variable === '1', size: o.size });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => a.family.localeCompare(b.family));
}

export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await listFonts(getR2Bucket()));
}

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  // Before reading the body: a font plus its form fields, never more (and never an unsized body).
  const big = bodyTooBig(req, MAX_FONT_BYTES + 64 * 1024);
  if (big) return big;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('Send the font as a file.');
  }
  const file = form.get('file');
  const family = cleanFamily(form.get('family'));
  if (!(file instanceof File)) return fail('Pick a font file.');
  if (!family) return fail('Give the font a name: letters, numbers, spaces and hyphens, up to 40.');
  if (file.size > MAX_FONT_BYTES) return fail(`A font can be at most ${MAX_FONT_BYTES / 1024 / 1024} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_FONT_BYTES) return fail(`A font can be at most ${MAX_FONT_BYTES / 1024 / 1024} MB.`);
  // What the file is comes from its own first bytes, never its name or the type the browser sent.
  const format = sniffFont(bytes);
  if (format === 'truetype' || format === 'opentype') return fail('That is a desktop font (.ttf or .otf). Convert it to .woff2 first (a free font converter does it in a minute), then add that.');
  if (!isWebFont(format)) return fail('That isn’t a web font. Use a .woff2 file (or .woff).');
  // Its table directory must hold together (a file that only starts like a font is not one).
  const tables = fontTables(bytes);
  if (!tables) return fail('That font file looks damaged. Download it again, or use another .woff2.');
  const bucket = getR2Bucket();
  if ((await listFonts(bucket)).length >= MAX_FONTS) return fail(`A site can keep ${MAX_FONTS} fonts. Remove one first.`);
  const t = FONT_TYPES[format];
  const name = `${crypto.randomUUID().replace(/-/g, '')}.${t.ext}`;
  const variable = tables.includes('fvar');
  await bucket.put(`${FONT_PREFIX}${name}`, bytes, { httpMetadata: { contentType: t.contentType }, customMetadata: { family, variable: variable ? '1' : '0' } });
  // Uploads at the same moment can each see room for one more: count again with this one in, and step back if over.
  if ((await listFonts(bucket)).length > MAX_FONTS) {
    await bucket.delete(`${FONT_PREFIX}${name}`);
    return fail(`A site can keep ${MAX_FONTS} fonts. Remove one first.`);
  }
  return ok({ file: name, family, variable, size: bytes.byteLength } satisfies StoredFont);
}

export async function DELETE(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const file = new URL(req.url).searchParams.get('file') ?? '';
  if (!FONT_FILE.test(file)) return fail('No such font.', 404);
  await getR2Bucket().delete(`${FONT_PREFIX}${file}`);
  // This data centre's cached copy goes at once; elsewhere, /api/fonts finds the font gone on the next request.
  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (edgeCache) await edgeCache.delete(new Request(new URL(`/api/fonts/${file}`, req.url).toString(), { method: 'GET' })).catch(() => false);
  return ok({ file });
}
