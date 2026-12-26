'use client';

// The Scene section's spots in the editor's preview (phase 2, docs/scene-section-design.md): drag a box
// to move it, drag its corner to resize it, drag the round dot to place the phone pin. Arrow keys move a
// selected box by 1% (Shift: 5%); with Alt they resize it. The new place goes back to the editor when the
// pointer is let go, like a dragged map pin (MapView), so one drag is one step in Undo.
//
// A finger is too wide for the boxes and their corners, so on a phone or touch screen the picture shows only the
// numbered pins and the links are chosen below it, three at a time: then Move area, Resize area (with Smaller and
// Larger, or its one corner) or Move number.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AREA_MIN, formatArea, type Area } from '@/lib/builder/area';
import { useEdit } from '@/components/builder/EditContext';
import s from './sections.module.css';

export interface EditSpot {
  /** The spot's place in the section's list (its path is spots.<index>.area). */
  index: number;
  label: string;
  area: Area;
}

type Mode = 'move' | 'size' | 'pin';

const round = (n: number) => Math.round(n * 2) / 2;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Where a drag leaves the box, kept inside the picture and at least AREA_MIN big. */
export function dragArea(start: Area, mode: Mode, dx: number, dy: number): Area {
  if (mode === 'move') return { ...start, x: round(clamp(start.x + dx, 0, 100 - start.w)), y: round(clamp(start.y + dy, 0, 100 - start.h)) };
  if (mode === 'size') return { ...start, w: round(clamp(start.w + dx, AREA_MIN, 100 - start.x)), h: round(clamp(start.h + dy, AREA_MIN, 100 - start.y)) };
  // The pin, in percent of the box: dx/dy are percent of the picture.
  return { ...start, px: round(clamp(start.px + (dx / start.w) * 100, 0, 100)), py: round(clamp(start.py + (dy / start.h) * 100, 0, 100)) };
}

/** Where pins stand in for boxes: the same screens sections.module.css shows the link chooser on. */
const TOUCH = '(hover: none), (max-width: 700px)';
const TOOLS: [Mode, string][] = [['move', 'Move area'], ['size', 'Resize area'], ['pin', 'Move number']];
function useTouch() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(TOUCH);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => window.matchMedia(TOUCH).matches,
    () => false,
  );
}
const HINT: Record<Mode, string> = { move: 'Drag the number to move the link.', size: 'Drag the corner, or use Smaller and Larger.', pin: 'Drag the number. The link area stays put.' };

/** `stage`: the picture, with the boxes given to it laid over it (render.tsx; only ever drawn in the browser). */
export default function SceneEdit({ sid, spots, stage }: { sid: string; spots: EditSpot[]; stage: (layer: React.ReactNode) => React.ReactNode }) {
  const edit = useEdit();
  const layer = useRef<HTMLDivElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [action, setAction] = useState<Mode>('move');
  const [first, setFirst] = useState(0);
  const start = first < spots.length ? first : 0;
  const three = spots.slice(start, start + 3);
  // Only there is a link ever chosen. With a mouse a clicked box must not stay chosen: the layer would go on
  // swallowing presses meant for the photo.
  const touch = useTouch();
  const selected = touch ? spots.find((sp) => sp.index === picked) : undefined;
  const resizing = !!selected && action === 'size';
  // The editor gives the page more room while a box is being resized.
  useEffect(() => {
    if (!resizing) return;
    edit?.onResizeMode?.(true);
    return () => edit?.onResizeMode?.(false);
  }, [edit, resizing]);
  /** After a choice: the buttons it brought are in view, and the keyboard is on the first of them. */
  function show() {
    requestAnimationFrame(() => {
      choices.current?.scrollIntoView({ block: 'nearest' });
      choices.current?.querySelector('button')?.focus({ preventScroll: true });
    });
  }
  function select(index: number | null) {
    setPicked(index);
    setAction('move');
  }
  // Boxes being dragged right now, by index; the section's own content takes over once the edit is sent.
  const [live, setLive] = useState<Record<number, Area>>({});
  const drag = useRef<{ index: number; mode: Mode; x: number; y: number; start: Area; last: Area } | null>(null);

  /** `own`: its own step in Undo, for a button pressed several times. */
  const send = (index: number, a: Area, own?: boolean) => edit?.onEdit(sid, `spots.${index}.area`, formatArea(a), own);

  function down(e: React.PointerEvent, sp: EditSpot, mode: Mode) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const start = live[sp.index] ?? sp.area;
    drag.current = { index: sp.index, mode, x: e.clientX, y: e.clientY, start, last: start };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    const box = layer.current?.getBoundingClientRect();
    if (!d || !box?.width) return;
    const a = dragArea(d.start, d.mode, ((e.clientX - d.x) / box.width) * 100, ((e.clientY - d.y) / box.height) * 100);
    d.last = a;
    setLive((l) => ({ ...l, [d.index]: a }));
  }
  /** `cancelled`: the browser took the touch over (a scroll), so nothing was meant to change. */
  function up(cancelled = false) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!cancelled && formatArea(d.last) !== formatArea(d.start)) send(d.index, d.last);
    setLive((l) => {
      const next = { ...l };
      delete next[d.index];
      return next;
    });
  }
  function key(e: React.KeyboardEvent, sp: EditSpot) {
    const step = e.shiftKey ? 5 : 1;
    const dir: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = dir[e.key];
    if (!v) return;
    e.preventDefault();
    send(sp.index, dragArea(sp.area, e.altKey ? 'size' : 'move', v[0], v[1]));
  }

  /** On a touch screen the number is what is held: it chooses the link first, then does what the buttons say. */
  function pinDown(e: React.PointerEvent, sp: EditSpot) {
    if (!touch) return down(e, sp, 'pin');
    if (selected?.index === sp.index) return down(e, sp, action);
    e.preventDefault();
    e.stopPropagation();
    select(sp.index);
    show();
  }

  return (
    <>
      {/* With a link chosen, a press beside its number is not a press on the photo (which opens the photo's picker). */}
      {stage(
        <div ref={layer} className={s.spotLayer} data-picked={selected ? '' : undefined} data-no-drag={selected ? '' : undefined}
          onPointerMove={move} onPointerUp={() => up()} onPointerCancel={() => up(true)}>
          {spots.map((sp) => {
            const a = live[sp.index] ?? sp.area;
            return (
              <div
                key={sp.index}
                className={s.editSpot}
                data-active={selected?.index === sp.index || undefined}
                data-resizing={(selected?.index === sp.index && action === 'size') || undefined}
                data-other-page={!three.includes(sp) || undefined}
                data-no-drag
                tabIndex={0}
                role="group"
                aria-label={`Spot ${sp.index + 1}, ${sp.label || 'no words yet'}: drag to move, arrow keys to nudge, Alt and arrows to resize`}
                style={{ ['--x' as string]: `${a.x}%`, ['--y' as string]: `${a.y}%`, ['--w' as string]: `${a.w}%`, ['--h' as string]: `${a.h}%`, ['--px' as string]: `${a.px}%`, ['--py' as string]: `${a.py}%` }}
                onFocus={() => { if (picked !== sp.index) select(sp.index); }}
                onPointerDown={(e) => down(e, sp, 'move')}
                onKeyDown={(e) => key(e, sp)}
              >
                <span className={s.editSpotName}>
                  {sp.index + 1}. {sp.label || 'New spot'}
                </span>
                <span className={s.editSpotPin} data-no-drag title="Where the phone pin sits" onPointerDown={(e) => pinDown(e, sp)}>
                  {sp.index + 1}
                </span>
                <span className={s.editSpotSize} data-no-drag title="Drag to resize" onPointerDown={(e) => down(e, sp, 'size')} />
              </div>
            );
          })}
        </div>
      )}
      {spots.length > 0 && (
        <div ref={choices} className={s.spotChoices} data-no-drag>
          {selected ? <>
            <p><strong>{selected.index + 1}. {selected.label || 'New spot'}</strong> · {HINT[action]}</p>
            <div role="group" aria-label="Picture link tools">
              {action === 'size' ? <>
                {([['− Smaller', -3], ['+ Larger', 3]] as const).map(([words, by]) => {
                  const next = dragArea(selected.area, 'size', by, by);
                  return (
                    <button key={words} type="button" disabled={next.w === selected.area.w && next.h === selected.area.h}
                      onClick={() => send(selected.index, next, true)}>{words}</button>
                  );
                })}
                <button type="button" data-finish="" onClick={() => setAction('move')}>Done resizing</button>
              </> : TOOLS.map(([mode, words]) => (
                <button key={mode} type="button" aria-pressed={action === mode} onClick={() => { setAction(mode); show(); }}>{words}</button>
              ))}
            </div>
            {action !== 'size' && <button type="button" onClick={() => { select(null); show(); }}>Change picture link</button>}
          </> : <>
            <p>Choose a picture link to move or resize it.</p>
            <ol>
              {three.map((sp) => (
                <li key={sp.index}>
                  <button type="button" onClick={() => { select(sp.index); show(); }}>
                    <span className={s.sceneNum} aria-hidden="true">{sp.index + 1}</span>{sp.label || 'New spot'}
                  </button>
                </li>
              ))}
            </ol>
            {spots.length > 3 && (
              <div role="group" aria-label="More picture links">
                <button type="button" disabled={!start} onClick={() => setFirst(start - 3)}>Previous links</button>
                <button type="button" disabled={start + 3 >= spots.length} onClick={() => setFirst(start + 3)}>More links</button>
              </div>
            )}
          </>}
        </div>
      )}
    </>
  );
}
