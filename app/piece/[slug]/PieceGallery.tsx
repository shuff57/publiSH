'use client';

import { useState } from 'react';
import Photo from '@/components/Photo';
import styles from './piece.module.css';

export default function PieceGallery({ images, name }: { images: string[]; name: string }) {
  const [active, setActive] = useState(0);

  return (
    <div className={styles.gallery}>
      <div className={styles.mainImage}>
        <Photo src={images[active]} alt={`${name}, photo ${active + 1} of ${images.length}`} ratio="var(--photo-shape, 4 / 5)" sizes="(max-width: 860px) 100vw, 55vw" priority />
      </div>
      {images.length > 1 && (
        <div className={styles.thumbs} role="group" aria-label="Photos">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              className={styles.thumb}
              aria-pressed={i === active}
              aria-label={`Show photo ${i + 1}`}
              onClick={() => setActive(i)}
            >
              <Photo src={src} alt="" ratio="1 / 1" sizes="96px" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
