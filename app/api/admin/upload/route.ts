import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/config';
import { getR2Bucket, uploadImage, generateImageKey, MAX_SIZE_BYTES } from '@/lib/r2';
import { bodyTooBig } from '@/lib/body-size';
import type { ApiResponse } from '@/lib/types';
import { isSessionOrigin } from '@/lib/same-origin';


export async function POST(req: Request) {
  const session = await auth();
  if (!session || session.user?.role !== "admin") {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'Unauthorized' },
      { status: 401 }
    );
  }

  if (!isSessionOrigin(req)) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  // Before reading the body: a photo plus its form fields, never more (and never an unsized body).
  const big = bodyTooBig(req, MAX_SIZE_BYTES + 64 * 1024);
  if (big) return big;

  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  const productSlug = formData.get('productSlug') as string | null;

  if (!file) {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'file is required' },
      { status: 400 }
    );
  }

  try {
    const bucket = getR2Bucket();
    const key = generateImageKey(productSlug ?? 'temp', file.name);
    const url = await uploadImage(bucket, file, key);

    return NextResponse.json<ApiResponse<{ url: string; key: string }>>({
      success: true,
      data: { url, key },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upload failed';
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: message },
      { status: 400 }
    );
  }
}
