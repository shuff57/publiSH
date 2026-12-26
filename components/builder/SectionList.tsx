'use client';

// "Sections" in the page editor: the page from top to bottom, one row a section. Tap a row to go to it; drag its dots or
// use the arrows to move it.
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, DotsSixVertical, Plus } from '@phosphor-icons/react';
import { useTap } from './useTap';
import css from './DesignerPanels.module.css';

export interface SectionRow {
  id: string;
  /** What it is ("Photo gallery"). */
  kind: string;
  /** Its own heading ("This season's scents"), when it has one. */
  heading?: string;
  /** "Hidden", "Shows in June"... */
  tag?: string;
}

function Row({ row, index, count, current, choose, move }: {
  row: SectionRow; index: number; count: number; current: boolean; choose: () => void; move: (to: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id });
  // Two parts of the same kind need different names.
  const name = row.heading ? `${row.kind}, ${row.heading}` : row.kind;
  return (
    <li ref={setNodeRef} className={css.row} data-selected={current || undefined} data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}>
      <button type="button" className={css.grip} {...attributes} {...listeners} aria-label={`Drag to move ${name}. Use space, then the arrow keys.`}>
        <DotsSixVertical size={18} weight="bold" aria-hidden="true" />
      </button>
      <button type="button" className={css.rowName} onClick={choose} aria-current={current || undefined}>
        <strong>{row.kind}</strong>
        {(row.tag || row.heading) && <small>{[row.tag, row.heading].filter(Boolean).join(' · ')}</small>}
      </button>
      <button type="button" className={css.arrow} disabled={index === 0} onClick={() => move(index - 1)} aria-label={`Move ${name} up`}><ArrowUp size={18} aria-hidden="true" /></button>
      <button type="button" className={css.arrow} disabled={index === count - 1} onClick={() => move(index + 1)} aria-label={`Move ${name} down`}><ArrowDown size={18} aria-hidden="true" /></button>
    </li>
  );
}

export default function SectionList({ rows, selected, choose, move, add }: {
  rows: SectionRow[];
  selected: string | null;
  choose: (id: string) => void;
  move: (from: number, to: number) => void;
  add: () => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const say = useTap();
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(rows.findIndex((r) => r.id === e.active.id), rows.findIndex((r) => r.id === e.over!.id));
  };
  return (
    <>
      <p className={css.help}>{rows.length ? say('Your page from top to bottom. Tap a part to go to it.') : 'This page is empty.'}</p>
      <DndContext id="designer-sections" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          <ol className={css.rows}>
            {rows.map((row, i) => (
              <Row key={row.id} row={row} index={i} count={rows.length} current={row.id === selected} choose={() => choose(row.id)} move={(to) => move(i, to)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <button type="button" className={css.wideButton} onClick={add}><Plus size={18} aria-hidden="true" /> Add a section</button>
    </>
  );
}
