'use client';

import { useEffect, useRef, useState } from 'react';
import { Play } from '@phosphor-icons/react';
import Photo from '@/components/Photo';
import { embedUrl, providerName, type VideoRef } from '@/lib/video';
import s from './sections.module.css';

/**
 * The Video section's player. Until the visitor presses play nothing is loaded from YouTube or Vimeo
 * (no requests, no cookies); the click swaps in the player, which then starts by itself.
 */
export default function VideoPlayer({ video, title, cover, focus, tall }: { video: VideoRef; title: string; cover: string; focus?: string; tall: boolean }) {
  const [playing, setPlaying] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  // Keyboard users land on the player that replaced the button, not at the top of the page.
  useEffect(() => {
    if (playing) frame.current?.focus();
  }, [playing]);
  const name = title || 'Video';
  return (
    <div className={s.videoFrame} data-shape={tall ? 'tall' : 'wide'}>
      {playing ? (
        <iframe
          ref={frame}
          src={embedUrl(video)}
          title={name}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <button type="button" className={s.videoStart} onClick={() => setPlaying(true)}>
          {cover ? <Photo src={cover} alt="" sizes={tall ? '360px' : '(max-width: 860px) 100vw, 1100px'} focus={focus} /> : <span className={s.videoBlank} aria-hidden="true">{title}</span>}
          <span className={s.videoPlay} aria-hidden="true">
            <Play size={26} weight="fill" />
          </span>
          <span className="sr-only">Play video: {name}.</span>
          <span className={s.videoFrom}>Plays from {providerName(video)}</span>
        </button>
      )}
    </div>
  );
}
