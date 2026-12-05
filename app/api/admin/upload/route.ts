import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/config';
import { getR2Bucket, uploadImage, generateImageKey } from '@/lib/r2';
import type { ApiResponse } from '@/lib/types';
import { isSameOrigin } from '@/lib/same-origin';


export async function POST(req: Request) {
  const session = await auth();
  if (!session || session.user?.role !== "admin") {
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: 'Unauthorized' },
      { status: 401 }
    );
  }

  if (!isSameOrigin(req)) {
    return NextResponse.json<ApiResponse<never>>({ success: false, error: 'Forbidden' }, { status: 403 });
  }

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
