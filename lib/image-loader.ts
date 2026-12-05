'use client';
// next/image loader (next.config.ts images.loaderFile). Uploaded photos get ?w= so the image route
// can serve a resized WebP; everything else (bundled /placeholders, /brand) is served as is.
import { pickWidth } from './image-widths';

export default function imageLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  if (src.startsWith('/api/images/')) {
    const w = pickWidth(width);
    return w ? `${src}?w=${w}` : src;
  }
  // Static files ignore the query; keeping a width in the URL keeps next/image's srcset distinct.
  return `${src}${src.includes('?') ? '&' : '?'}w=${width}`;
}
