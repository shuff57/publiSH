'use client';

// "Before going live" on a card: the ticks the owner must make, how many are made, and Make it live beside that count,
// all in one boxed block so the checks don't read as the free trial's. The count is a label only: the button is
// exactly as it was (the browser's own "required" on each box still stops the press until every one is ticked).
import { useEffect, useRef, useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

export interface LaunchCheckItem {
  name: string;
  label: string;
}

export default function LaunchChecks({ items, button }: { items: LaunchCheckItem[]; /** The form's Make it live button, drawn by the board. */ button: React.ReactNode }) {
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  // A browser that restores ticked boxes on reload (Firefox) must not show 0 while they are ticked.
  useEffect(() => {
    const now: Record<string, boolean> = {};
    box.current?.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((i) => { now[i.name] = i.checked; });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the restored DOM once after mount
    setTicked(now);
  }, []);
  const n = items.filter((i) => ticked[i.name]).length;
  const ready = n === items.length;
  return (
    <div ref={box} className={styles.liveBlock} data-ready={ready || undefined}>
      <fieldset className={styles.launchCheck}>
        <legend className={ui.label}>Before going live</legend>
        <p className={styles.checkCount} aria-live="polite" data-part="check-count">{n} of {items.length} checked</p>
        {items.map((i) => (
          <label key={i.name} className={styles.check}>
            <input type="checkbox" name={i.name} required onChange={(e) => setTicked((t) => ({ ...t, [i.name]: e.target.checked }))} />
            <span>{i.label}</span>
          </label>
        ))}
      </fieldset>
      <div className={styles.liveRow}>
        {button}
        <span className={styles.liveWait} data-part="live-wait">{ready ? 'All checked.' : `Waiting: ${n} of ${items.length} checked`}</span>
      </div>
    </div>
  );
}
