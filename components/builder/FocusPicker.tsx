'use client';

import { useRef } from 'react';
import { focusPosition } from '@/lib/builder/types';
import styles from './Editor.module.css';

const parse = (v: string): [number, number] => {
  const m = /^(\d{1,3}) (\d{1,3})$/.exec(v);
  return m ? [Math.min(100, Number(m[1])), Math.min(100, Number(m[2]))] : [50, 50];
};
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * Where a photo is kept in view when the page crops it (wide on a computer, tall on a phone). The
 * owner taps the part that matters; the two small frames show both crops. Arrow keys move the point.
 */
export default function FocusPicker({ src, value, onChange, label }: { src: string; value: string; onChange: (v: string) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  // A finger only sets the point with a tap, so scrolling the panel past the photo never moves it.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [x, y] = parse(value);
  const set = (nx: number, ny: number) => onChange(`${clamp(nx)} ${clamp(ny)}`);
  const pos = focusPosition(`${x} ${y}`) ?? '50% 50%';

  function fromPointer(e: { clientX: number; clientY: number }) {
    const r = box.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    set(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
  }

  function onKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 10 : 2;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = move[e.key];
    if (!d) return;
    e.preventDefault();
    set(x + d[0], y + d[1]);
  }

  return (
    <div className={styles.focus}>
      <div
        ref={box}
        className={styles.focusBox}
        tabIndex={0}
        role="group"
        aria-label={`${label}: the part kept in view, ${x}% across and ${y}% down. Arrow keys move it.`}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') {
            touch.current = { x: e.clientX, y: e.clientY };
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          fromPointer(e);
        }}
        onPointerMove={(e) => e.pointerType !== 'touch' && e.buttons === 1 && fromPointer(e)}
        onPointerUp={(e) => {
          const t = touch.current;
          touch.current = null;
          if (e.pointerType === 'touch' && t && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 8) fromPointer(e);
        }}
        onPointerCancel={() => (touch.current = null)}
        onKeyDown={onKey}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the owner's own upload, shown whole */}
        <img src={src} alt="" draggable={false} />
        <span className={styles.focusDot} style={{ left: `${x}%`, top: `${y}%` }} aria-hidden="true" />
      </div>
      <div className={styles.focusCrops} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" style={{ objectPosition: pos }} className={styles.cropWide} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" style={{ objectPosition: pos }} className={styles.cropTall} />
      </div>
      <p className={styles.help}>
        Tap the part that must always show. The small frames are how it is cropped on a computer and on a phone.
        {(x !== 50 || y !== 50) && (
          <>
            {' '}
            <button type="button" className={styles.inlineLink} onClick={() => onChange('')}>Back to the middle</button>
          </>
        )}
      </p>
    </div>
  );
}
