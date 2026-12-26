// "Position and size" in the Designer view's settings while Move & resize is on: the number fields and buttons that do
// what dragging does, so it all works without a mouse. The preview does the measuring (Arrange.tsx).
import { useEffect, useRef } from 'react';
import { adjustedBlocks, type Device } from '@/lib/builder/adjust';
import type { Section } from '@/lib/builder/types';
import type { ArrangeCommand, BlockReport } from './Arrange';
import styles from './Editor.module.css';

const FIELDS = [
  { key: 'x', label: 'X (from left)' },
  { key: 'y', label: 'Y (from top)' },
  { key: 'w', label: 'Width' },
  { key: 'h', label: 'Height' },
] as const;

/** `report`: each time the preview reports, the box shows what was applied, even when that is what it was before. */
function PixelField({ id, label, value, set, report }: { id: string; label: string; value: number; set: (n: number) => void; report?: unknown }) {
  const ref = useRef<HTMLInputElement>(null);
  const setRef = useRef(set);
  const shown = useRef(value);
  useEffect(() => {
    setRef.current = set;
  }, [set]);
  useEffect(() => {
    shown.current = value;
    const input = ref.current;
    if (input) input.value = String(value);
  }, [value, report]);
  // The browser's own "change": Enter, leaving the box, or the up and down arrows. Not every key press.
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const onChange = () => {
      const n = Number(input.value);
      if (input.value.trim() === '' || !Number.isFinite(n)) input.value = String(shown.current);
      else if (n !== shown.current) setRef.current(Math.round(n));
    };
    input.addEventListener('change', onChange);
    return () => input.removeEventListener('change', onChange);
  }, []);
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <input ref={ref} id={id} className={styles.input} type="number" step={1} defaultValue={value} />
    </div>
  );
}

export function PositionPanel({
  section,
  device,
  block,
  adjustable,
  command,
  report,
}: {
  section: Section;
  /** The layout the preview's width is editing; null at a width that shows the preset. */
  device: Device | null;
  /** The block selected on the preview, when it is in this section. */
  block: BlockReport | null;
  adjustable: boolean;
  command: (c: ArrangeCommand) => void;
  report?: unknown;
}) {
  const moved = !!device && (adjustedBlocks(section, device).length > 0 || !!section.adjust?.[device]?.grow);
  const layout = device === 'phone' ? 'phone' : 'computer';
  return (
    <section className={styles.group} aria-label="Position and size" data-position="">
      <h3 className={styles.groupTitle}>Position and size</h3>
      {!device ? (
        <p className={styles.note}>At this width visitors see the preset layout. Choose Computer or Phone in the top bar.</p>
      ) : !adjustable ? (
        <p className={styles.note}>This section stays where the preset puts it.</p>
      ) : (
        <>
          <p className={styles.note}>
            You are changing the <strong>{layout} layout</strong>. The {device === 'phone' ? 'computer' : 'phone'} layout stays as it is.
          </p>
          {block ? (
            <>
              <p><strong>{block.label}</strong>{block.adjusted ? ' (moved or resized)' : ''}</p>
              <div className={styles.positionGrid}>
                {FIELDS.map((f) => (
                  <PixelField
                    key={`${block.sid}-${block.path}-${device}-${f.key}`}
                    id={`position-${f.key}`}
                    label={f.label}
                    value={block[f.key]}
                    report={report}
                    set={(n) => command({ op: 'set', values: { [f.key]: n } })}
                  />
                ))}
              </div>
              <div className={styles.positionGrid}>
                <button type="button" className={styles.secondary} onClick={() => command({ op: 'stack', where: 'front' })}>Bring to front</button>
                <button type="button" className={styles.secondary} onClick={() => command({ op: 'stack', where: 'back' })}>Send to back</button>
                <button type="button" className={styles.secondary} disabled={!block.adjusted} onClick={() => command({ op: 'reset' })}>Reset to preset</button>
              </div>
            </>
          ) : (
            <p className={styles.help}>
              Tap a heading, photo, button or card on the page. Drag it to move it, or drag its handles to resize it. Arrow keys move it one
              pixel, Shift and an arrow ten.
            </p>
          )}
          <button type="button" className={styles.secondary} disabled={!moved} onClick={() => command({ op: 'resetSection', sid: section.id })}>
            Reset section to preset
          </button>
        </>
      )}
    </section>
  );
}
