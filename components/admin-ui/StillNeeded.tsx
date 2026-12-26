'use client';

// What a form still asks for, in its bar: "Still needed: day, time and price." Each word goes to its box, because the box is
// often further down than the screen shows.
import { Fragment } from 'react';
import styles from './PieceForm.module.css';

export interface Needed { says: string; /** The id of its box. */ box: string }

export default function StillNeeded({ items, otherwise }: { items: Needed[]; /** Said when nothing is missing. */ otherwise: string }) {
  if (!items.length) return <>{otherwise} What you typed is safe.</>;
  return (
    <>
      Still needed:{' '}
      {items.map(({ says, box }, i) => (
        <Fragment key={says}>
          {i > 0 && (i === items.length - 1 ? ' and ' : ', ')}
          <button type="button" className={styles.goThere} onClick={() => {
            const el = document.getElementById(box);
            for (let d = el?.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
            el?.scrollIntoView({ block: 'center' });
            el?.focus({ preventScroll: true });
          }}>{says}</button>
        </Fragment>
      ))}.
      {/* On a phone three things fill the line; a second line would cover the form. It is still read out. */}
      <span className={items.length > 2 ? styles.safeToo : undefined}> What you typed is safe.</span>
    </>
  );
}
