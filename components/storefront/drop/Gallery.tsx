'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import styles from './Gallery.module.css';

interface ProductGalleryProps {
  images: readonly string[];
  name: string;
}

export default function Gallery({ images: rawImages, name }: ProductGalleryProps) {
  // Drop empty/blank entries — products created without R2 hosting (local
  // dev with R2_PUBLIC_URL unset, or admin saves without uploading) can
  // have `[]` or `[""]`. Passing those to next/image emits the
  // "empty string was passed to src" console error and triggers a full
  // page re-download.
  const images = rawImages.filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
  const [activeIdx, setActiveIdx] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Observe which mobile slide is centered to drive the dot indicator.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) {
          const idx = slideRefs.current.findIndex((el) => el === visible.target);
          if (idx !== -1) setActiveIdx(idx);
        }
      },
      { root: track, threshold: [0.5, 0.75, 1] }
    );
    slideRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [images.length]);

  if (images.length === 0) {
    return (
      <div className={styles.gallery}>
        <div className={`${styles.main} ${styles.placeholder}`} aria-label={`${name} (no image)`}>
          <span>{name}</span>
        </div>
      </div>
    );
  }

  function jumpToSlide(idx: number) {
    const el = slideRefs.current[idx];
    if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }

  // Keyboard users who focus the scrollable carousel can step between slides (WCAG 2.1.1).
  function onTrackKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const last = images.length - 1;
    const next =
      e.key === 'ArrowRight' ? Math.min(last, activeIdx + 1)
      : e.key === 'ArrowLeft' ? Math.max(0, activeIdx - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    setActiveIdx(next);
    jumpToSlide(next);
  }

  return (
    <div className={styles.gallery}>
      {/* Desktop: main image + thumbnail strip */}
      <div className={styles.main}>
        <Image
          src={images[activeIdx]}
          alt={name}
          fill
          priority
          sizes="(max-width: 768px) 100vw, 500px"
          className={`img-cover ${styles.mainImg}`}
        />
      </div>

      {images.length > 1 && (
        <div className={styles.thumbs}>
          {images.map((img, i) => (
            <button
              key={i}
              onClick={() => setActiveIdx(i)}
              aria-label={`View image ${i + 1}`}
              aria-pressed={activeIdx === i}
              className={styles.thumb}
            >
              <Image
                src={img}
                alt={`${name} — view ${i + 1}`}
                fill
                sizes="68px"
                className="img-cover"
              />
            </button>
          ))}
        </div>
      )}

      {/* Mobile: horizontal scroll-snap carousel */}
      <div ref={trackRef} className={styles.snapTrack} role="group" aria-label="Product images" aria-roledescription="carousel" tabIndex={0} onKeyDown={onTrackKeyDown}>
        {images.map((img, i) => (
          <div
            key={i}
            ref={(el) => {
              slideRefs.current[i] = el;
            }}
            className={styles.snapSlide}
          >
            <Image
              src={img}
              alt={i === 0 ? name : `${name} — view ${i + 1}`}
              fill
              priority={i === 0}
              sizes="100vw"
              className="img-cover"
            />
          </div>
        ))}
      </div>

      {images.length > 1 && (
        <div className={styles.dots} role="group" aria-label="Gallery position">
          {images.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Go to image ${i + 1}`}
              aria-current={activeIdx === i ? 'true' : undefined}
              data-active={activeIdx === i}
              className={styles.dot}
              onClick={() => jumpToSlide(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
