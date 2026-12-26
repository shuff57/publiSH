'use client';

import { useState } from 'react';
import { tickerGroup } from '@/lib/announcement';
import styles from './AnnouncementBar.module.css';

/**
 * The moving words of the announcement bar: four equal groups that slide by one group and start again (globals.css
 * jt-marquee, -25%). It holds still under the mouse or while its button has the focus. The button lies unseen over the
 * whole bar, so a tap or a key press stops the words and the next one starts them; its label shows on keyboard focus.
 */
export default function Ticker({ text }: { text: string }) {
  // null: nobody has pressed the button, so hover and focus decide.
  const [paused, setPaused] = useState<boolean | null>(null);
  const group = tickerGroup(text);
  return (
    <div className={styles.ticker} data-paused={paused ?? undefined}>
      <div className={`jt-announcement-track ${styles.track}`} aria-hidden="true">
        <span>{group}</span>
        <span>{group}</span>
        <span>{group}</span>
        <span>{group}</span>
      </div>
      <button type="button" className={styles.pause} onClick={() => setPaused(!paused)}>
        <span className={styles.pauseLabel}>{paused ? 'Play announcement' : 'Pause announcement'}</span>
      </button>
    </div>
  );
}
