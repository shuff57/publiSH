'use client';

// "Loading photo…" and "Photo didn't load · Try again" over the scene pictures in the editor's Preview. Only the
// editor's own frame has this: there the picture can be drawn again after the links on it, leaving an empty box.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageDoc } from '@/lib/builder/types';
import styles from './Canvas.module.css';

function PictureStatus({ image }: { image: HTMLImageElement }) {
  const [state, setState] = useState<'loading' | 'failed' | 'done'>('done');
  useEffect(() => {
    let gone = false;
    const done = () => { if (!gone) setState('done'); };
    const failed = () => { if (!gone) setState('failed'); };
    image.addEventListener('load', done);
    image.addEventListener('error', failed);
    queueMicrotask(() => {
      if (!image.complete) { if (!gone) setState('loading'); return; }
      // Over before anyone listened. A drawing with no size of its own reads as 0 wide: ask the browser to decode it.
      if (image.naturalWidth) done();
      else image.decode().then(done, failed);
    });
    return () => {
      gone = true;
      image.removeEventListener('load', done);
      image.removeEventListener('error', failed);
    };
  }, [image]);
  if (state === 'done' || !image.parentElement) return null;
  return createPortal(
    <div className={styles.photoStatus} role="status">
      {state === 'failed' ? <>Photo didn’t load.
        <button type="button" onClick={() => {
          setState('loading');
          // Setting the address again, even to the same one, makes the browser fetch the picture again.
          image.setAttribute('src', image.getAttribute('src') ?? '');
        }}>Try again</button>
      </> : 'Loading photo…'}
    </div>,
    image.parentElement
  );
}

/** `doc`: the page shown, so the pictures are found again after it changes. */
export default function ScenePhotoStatus({ doc }: { doc: PageDoc }) {
  const [images, setImages] = useState<HTMLImageElement[]>([]);
  useEffect(() => {
    queueMicrotask(() => setImages(Array.from(document.querySelectorAll<HTMLImageElement>('[data-section="scene"] img'))));
  }, [doc]);
  return images.filter((image) => image.isConnected).map((image, i) => <PictureStatus key={`${i} ${image.getAttribute('src')}`} image={image} />);
}
