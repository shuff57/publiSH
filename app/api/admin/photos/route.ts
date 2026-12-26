import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { getR2Bucket } from '@/lib/r2';
import { isSessionOrigin } from '@/lib/same-origin';
import { deleteUnusedPhoto, isLibraryKey, listLibrary } from '@/lib/photo-library';

// GET: the site's photo library (lib/photo-library.ts). DELETE { key }: removes a photo nothing uses.
const isAdmin = async () => (await auth())?.user?.role === 'admin';

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  try {
    const data = await listLibrary(getD1(), getR2Bucket());
    return NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[photos] list failed', err);
    return NextResponse.json({ success: false, error: 'The photos could not be loaded. Try again in a moment.' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!isSessionOrigin(req)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { key?: unknown } | null;
  if (!isLibraryKey(body?.key)) return NextResponse.json({ success: false, error: 'That is not a photo on this site.' }, { status: 400 });
  const r = await deleteUnusedPhoto(getD1(), getR2Bucket(), body.key);
  if (!r.ok) return NextResponse.json({ success: false, error: `Still used: ${r.usedIn.join(', ')}.`, usedIn: r.usedIn }, { status: 409 });
  return NextResponse.json({ success: true });
}
