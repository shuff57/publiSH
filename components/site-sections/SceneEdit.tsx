'use client';

// The Scene section's spots in the editor's preview (phase 2, docs/scene-section-design.md): drag a box
// to move it, drag its corner to resize it, drag the round dot to place the phone pin. Arrow keys move a
// selected box by 1% (Shift: 5%); with Alt they resize it. The new place goes back to the editor when the
// pointer is let go, like a dragged map pin (MapView), so one drag is one step in Undo.
import { useRef, useState } from 'react';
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

export default function SceneEdit({ sid, spots }: { sid: string; spots: EditSpot[] }) {
  const edit = useEdit();
  const layer = useRef<HTMLDivElement>(null);
  // Boxes being dragged right now, by index; the section's own content takes over once the edit is sent.
  const [live, setLive] = useState<Record<number, Area>>({});
  const drag = useRef<{ index: number; mode: Mode; x: number; y: number; start: Area; last: Area } | null>(null);

  const send = (index: number, a: Area) => edit?.onEdit(sid, `spots.${index}.area`, formatArea(a));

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
  function up() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (formatArea(d.last) !== formatArea(d.start)) send(d.index, d.last);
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

  return (
    <div ref={layer} className={s.spotLayer} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {spots.map((sp) => {
        const a = live[sp.index] ?? sp.area;
        return (
          <div
            key={sp.index}
            className={s.editSpot}
            data-no-drag
            tabIndex={0}
            role="group"
            aria-label={`Spot ${sp.index + 1}, ${sp.label || 'no words yet'}: drag to move, arrow keys to nudge, Alt and arrows to resize`}
            style={{ ['--x' as string]: `${a.x}%`, ['--y' as string]: `${a.y}%`, ['--w' as string]: `${a.w}%`, ['--h' as string]: `${a.h}%`, ['--px' as string]: `${a.px}%`, ['--py' as string]: `${a.py}%` }}
            onPointerDown={(e) => down(e, sp, 'move')}
            onKeyDown={(e) => key(e, sp)}
          >
            <span className={s.editSpotName}>
              {sp.index + 1}. {sp.label || 'New spot'}
            </span>
            <span className={s.editSpotPin} data-no-drag title="Where the phone pin sits" onPointerDown={(e) => down(e, sp, 'pin')}>
              {sp.index + 1}
            </span>
            <span className={s.editSpotSize} data-no-drag title="Drag to resize" onPointerDown={(e) => down(e, sp, 'size')} />
          </div>
        );
      })}
    </div>
  );
}
