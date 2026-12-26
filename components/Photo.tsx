import Image from 'next/image';
import type { BlockProps } from '@/lib/builder/adjust';
import styles from './Photo.module.css';

interface PhotoProps {
  /** Missing photos render as an empty frame of the same shape. */
  src: string | null | undefined;
  alt: string;
  /** CSS aspect ratio, e.g. "4 / 5". Omit to fill the parent (parent must be positioned). */
  ratio?: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
  /** Slow zoom when the closest link is hovered. */
  zoom?: boolean;
  /** The part kept in view when cropped, as CSS object-position ("50% 30%"); centre when omitted. */
  focus?: string;
  /** A page block moved or resized by its owner (lib/builder/adjust.ts). */
  block?: BlockProps;
}

/**
 * Every product photo goes through this frame, so photos taken on different phones in
 * different light still sit together: same crop, same warm tone, same dark vignette.
 */
export default function Photo({ src, alt, ratio, sizes = '100vw', priority, className, zoom, focus, block }: PhotoProps) {
  return (
    <div
      {...block}
      className={`${styles.frame} ${zoom ? styles.zoom : ''} ${className ?? ''}`}
      style={{ ...(ratio ? { aspectRatio: ratio } : { position: 'absolute', inset: 0 }), ...block?.style }}
    >
      {src ? <Image src={src} alt={alt} fill sizes={sizes} priority={priority} className={styles.img} style={focus ? { objectPosition: focus } : undefined} /> : null}
    </div>
  );
}
