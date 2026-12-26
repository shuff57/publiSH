'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { CanvasEditContext } from '@/components/builder/EditContext';
import Editable from '@/components/builder/Editable';
import { DESIGN_WIDTH, MAX_COLUMNS, MAX_ROWS, ROW_PX, clampSpot, fill, readCount, readSpot, readingOrder, snap, writeSpot, type Spot } from '@/lib/builder/canvas';
import { safeHref } from '@/lib/builder/rich-text';
import { focusPosition, type LinkValue, type ListItem, type Section } from '@/lib/builder/types';
import s from './FreeCanvas.module.css';
import site from './sections.module.css';

const PHONE = '(max-width: 600px)';
const WIDE = '(min-width: 961px)';

/** Which arrangement the preview is showing: the computer's, the phone's, or (between them) the plain stack. */
function useDevice(on: boolean) {
  const [device, setDevice] = useState<'desktop' | 'phone' | null>(null);
  useEffect(() => {
    if (!on) return;
    const wide = window.matchMedia(WIDE);
    const phone = window.matchMedia(PHONE);
    const read = () => setDevice(wide.matches ? 'desktop' : phone.matches ? 'phone' : null);
    read();
    wide.addEventListener('change', read);
    phone.addEventListener('change', read);
    return () => { wide.removeEventListener('change', read); phone.removeEventListener('change', read); };
  }, [on]);
  return device;
}

const str = (item: ListItem, key: string) => (typeof item[key] === 'string' ? (item[key] as string) : '');

function vars(a: Spot | null, p: Spot | null): CSSProperties {
  return {
    ...(a ? { '--x': `${a.x}%`, '--y': a.y, '--w': `${a.w}%`, ...(a.h ? { '--h': a.h } : {}), '--z': a.z } : { '--w': '100%' }),
    ...(p ? { '--px': `${p.x}%`, '--py': `${p.y}px`, '--pw': `${p.w}%`, '--ph': p.h ? `${p.h}px` : 'auto', '--pz': p.z } : {}),
  } as CSSProperties;
}

const linkClass = (look: string) => (look === 'link' ? site.textLink : look === 'outline' ? 'btn btn-outline' : 'btn');

type Drag = { index: number; pointer: number; mode: 'move' | 'size'; x: number; y: number; from: Spot; to: Spot | null };

export default function FreeCanvas({ sec, level, editing: typing }: { sec: Section; level: 1 | 2; editing: boolean }) {
  const edit = useContext(CanvasEditContext);
  // Only the editor's preview provides this: `typing` is off while "Move & resize" is on, the canvas's own tools are not.
  const editing = typing || !!edit;
  const device = useDevice(editing && !!edit);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const saves = useRef(0);
  const [live, setLive] = useState<{ index: number; spot: Spot; dx: number; dy: number } | null>(null);
  const items = Array.isArray(sec.content.pieces) ? (sec.content.pieces as ListItem[]) : [];
  const columns = readCount(sec.content.columns, MAX_COLUMNS);
  const rows = readCount(sec.content.rows, MAX_ROWS);

  const desktop = fill(items.map((it) => readSpot(it.at)), 40);
  // The phone keeps the plain stack until something on it has been moved.
  const storedPhone = items.map((it) => readSpot(it.atPhone));
  const phone = storedPhone.some(Boolean);
  const phoneSpots = phone ? fill(storedPhone, 100) : storedPhone;
  const field = device === 'phone' ? 'atPhone' : 'at';
  const design = Number(sec.content.design) || DESIGN_WIDTH;
  /** Screen pixels per stored pixel: under 1 where the computer arrangement is drawn smaller than it was made. */
  const scale = () => (device === 'desktop' && box.current ? Math.min(1, box.current.getBoundingClientRect().width / design || 1) : 1);

  /** Where a piece is drawn now, in the canvas's own numbers. */
  function measure(index: number, moving = true): Spot {
    const stored = device === 'phone' ? phoneSpots[index] : desktop[index];
    const root = box.current!;
    const el = root.querySelector<HTMLElement>(`[data-piece="${index}"]`)!;
    const b = root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const kind = str(items[index], 'kind');
    const spot = stored && (device === 'desktop' || phone)
      ? stored
      : clampSpot({ x: ((r.left - b.left) / b.width) * 100, y: (r.top - b.top) / scale(), w: (r.width / b.width) * 100, h: kind === 'photo' ? r.height / scale() : 0, z: 1 });
    if (!moving || kind === 'photo' || spot.w < 99) return spot;
    // As wide as the canvas, it could not move sideways: take the width of its words, and a tenth to spare.
    const words = el.querySelector<HTMLElement>('[data-part], .btn');
    if (!words) return spot;
    const range = document.createRange();
    range.selectNodeContents(words);
    const ink = range.getBoundingClientRect?.().width ?? 0;
    return ink ? clampSpot({ ...spot, w: ((ink * 1.1) / b.width) * 100 }) : spot;
  }

  /** Saves one piece's place as one undo step. The first move on a phone also keeps where every other piece was. */
  function save(index: number, spot: Spot, same?: string) {
    if (!edit) return;
    const group = same ?? `${sec.id}:place:${++saves.current}`;
    if (device === 'phone' && !phone) {
      items.forEach((_, i) => { if (i !== index) edit.onEdit(sec.id, `pieces.${i}.atPhone`, writeSpot(measure(i, false)), false, group); });
    }
    edit.onEdit(sec.id, `pieces.${index}.${field}`, writeSpot(spot), false, group);
  }

  function lines(index: number) {
    const root = box.current!;
    const b = root.getBoundingClientRect();
    const xs = [0, b.width / 2, b.width, ...Array.from({ length: columns }, (_, i) => (b.width * i) / columns)];
    const ys = [0, ...Array.from({ length: rows }, (_, i) => (i + 1) * ROW_PX * scale())];
    root.querySelectorAll<HTMLElement>('[data-piece]').forEach((el) => {
      if (Number(el.dataset.piece) === index) return;
      const r = el.getBoundingClientRect();
      xs.push(r.left - b.left, r.right - b.left);
      ys.push(r.top - b.top, r.bottom - b.top);
    });
    return { width: b.width, xs, ys };
  }

  function down(index: number, mode: Drag['mode'], e: PointerEvent<HTMLElement>) {
    if (!device || e.button !== 0) return;
    // A press inside words being typed selects them, as usual.
    const target = e.target as HTMLElement;
    if (target.closest('[data-arrange-ui]')) return;
    const handle = !!target.closest('[data-canvas-grip]');
    if (!handle && (document.activeElement as HTMLElement | null)?.isContentEditable && document.activeElement!.contains(target)) return;
    if (handle) e.preventDefault();
    drag.current = { index, pointer: e.pointerId, mode, x: e.clientX, y: e.clientY, from: measure(index), to: null };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.to && Math.hypot(dx, dy) < 4) return;
    if (!d.to) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      (document.activeElement as HTMLElement | null)?.blur();
    }
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const { width, xs, ys } = lines(d.index);
    const near = e.altKey ? () => false : () => true;
    const el = box.current!.querySelector<HTMLElement>(`[data-piece="${d.index}"]`)!;
    // Worked out in screen pixels, saved in the arrangement's own.
    const f = scale();
    const height = d.from.h ? d.from.h * f : el.getBoundingClientRect().height;
    const w = (d.from.w / 100) * width;
    let spot: Spot;
    if (d.mode === 'move') {
      let left = (d.from.x / 100) * width + dx;
      let top = d.from.y * f + dy;
      if (near()) { left = snap(left, [0, w], xs); top = snap(top, [0, height], ys); }
      spot = { ...d.from, x: (left / width) * 100, y: top / f };
    } else {
      const left = (d.from.x / 100) * width;
      let right = left + w + dx;
      let bottom = d.from.y * f + height + dy;
      if (near()) { right = snap(right, [0], xs); bottom = snap(bottom, [0], ys); }
      spot = { ...d.from, w: ((right - left) / width) * 100, h: Math.max(24, bottom / f - d.from.y) };
    }
    d.to = clampSpot(spot);
    setLive({ index: d.index, spot: d.to, dx: d.mode === 'move' ? dx : 0, dy: d.mode === 'move' ? dy : 0 });
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    setLive(null);
    if (d.to && e.type === 'pointerup') {
      // The click the browser sends after a drag would open the photo chooser.
      const swallow = (click: Event) => { click.stopPropagation(); click.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      save(d.index, d.to);
    }
  }

  function key(index: number, mode: Drag['mode'], e: KeyboardEvent) {
    const step = e.shiftKey ? 10 : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by || !device) return;
    e.preventDefault();
    const from = measure(index);
    const width = box.current!.getBoundingClientRect().width || 1;
    const height = from.h || box.current!.querySelector<HTMLElement>(`[data-piece="${index}"]`)!.getBoundingClientRect().height / scale();
    save(index, mode === 'move'
      ? clampSpot({ ...from, x: from.x + (by[0] / width) * 100, y: from.y + by[1] })
      : clampSpot({ ...from, w: from.w + (by[0] / width) * 100, h: Math.max(24, height + by[1]) }), `${sec.id}:keys:${device}:${mode}:${index}`);
  }

  function add(kind: string) {
    const below = (spots: (Spot | null)[], w: number, h: number) => writeSpot({ x: 0, y: Math.max(0, ...spots.map((p) => (p ? p.y + (p.h || ROW_PX) : 0))) + 16, w, h, z: 1 });
    edit?.addWith?.(sec.id, 'pieces', {
      kind,
      at: below(desktop, 40, kind === 'photo' ? 240 : 0),
      ...(phone ? { atPhone: below(phoneSpots, 100, kind === 'photo' ? 200 : 0) } : {}),
    });
  }

  /** In front of, or behind, every other piece: the layers are numbered again, one each. */
  function stack(index: number, to: 'front' | 'back') {
    const spots = items.map((_, i) => (device === 'phone' && phone ? phoneSpots[i]! : device === 'phone' ? measure(i, false) : desktop[i]));
    const rest = items.map((_, i) => i).filter((i) => i !== index).sort((a, b) => spots[a].z - spots[b].z || a - b);
    const inOrder = to === 'front' ? [...rest, index] : [index, ...rest];
    const group = `${sec.id}:stack:${++saves.current}`;
    inOrder.forEach((i, z) => edit?.onEdit(sec.id, `pieces.${i}.${field}`, writeSpot({ ...spots[i], z: z + 1 }), false, group));
  }

  const guide = (key: 'columns' | 'rows', n: number) => edit?.onEdit(sec.id, key, String(n), true);
  const order = sec.content.order === 'list' ? items.map((_, i) => i) : readingOrder(desktop);
  const firstHeading = order.find((i) => str(items[i], 'kind') === 'heading' && str(items[i], 'text'));
  const rowsNow = device === 'phone' && !phone ? 0 : rows;

  return (
    <>
      {editing && edit && (
        // data-arrange-ui: "Move & resize" leaves these buttons alone.
        <div className={s.bar} data-no-drag data-arrange-ui>
          {(['heading', 'text', 'photo', 'button'] as const).map((k) => <button key={k} type="button" onClick={() => add(k)}>+ {k[0].toUpperCase() + k.slice(1)}</button>)}
          <button type="button" disabled={columns >= MAX_COLUMNS} onClick={() => guide('columns', columns + 1)}>+ Column</button>
          <button type="button" disabled={columns === 0} onClick={() => guide('columns', columns - 1)}>− Column</button>
          <button type="button" disabled={rows >= MAX_ROWS} onClick={() => guide('rows', rows + 1)}>+ Row</button>
          <button type="button" disabled={rows === 0} onClick={() => guide('rows', rows - 1)}>− Row</button>
          {device === null && <span role="status">To move things, switch to Computer or Phone.</span>}
        </div>
      )}
      <div
        ref={box}
        className={[s.canvas, editing && device ? s.editing : '', live ? s.dragging : ''].filter(Boolean).join(' ')}
        data-phone={phone ? '' : undefined}
        // Keeps a drag here from moving the whole section. Not data-no-drag: the editor hides those while words are typed.
        tabIndex={editing ? -1 : undefined}
        // Guide rows also hold the canvas open: shrunk with the computer arrangement, plain on a phone.
        style={{ '--design': design, '--rows': `calc(${rows * ROW_PX} * min(1px, 100vw / ${design}))`, '--prows': `${(phone ? rows : 0) * ROW_PX}px` } as CSSProperties}
        onPointerMove={editing ? move : undefined}
        onPointerUp={editing ? up : undefined}
        onPointerCancel={editing ? up : undefined}
        onDragStart={editing ? (e) => e.preventDefault() : undefined}
      >
        {editing && device && Array.from({ length: Math.max(0, columns - 1) }, (_, i) => <span key={`c${i}`} className={`${s.guide} ${s.col}`} style={{ left: `${((i + 1) * 100) / columns}%` }} />)}
        {editing && device && Array.from({ length: rowsNow }, (_, i) => <span key={`r${i}`} className={`${s.guide} ${s.row}`} style={{ top: device === 'desktop' ? `calc(${(i + 1) * ROW_PX} * min(1px, 100cqw / ${design}))` : (i + 1) * ROW_PX }} />)}
        {order.map((i) => {
          const item = items[i];
          const kind = str(item, 'kind');
          const moving = live?.index === i ? live.spot : null;
          const a = device === 'desktop' && moving ? moving : desktop[i];
          const p = device === 'phone' && moving ? moving : phone ? phoneSpots[i] : null;
          const words = str(item, 'text');
          const size = str(item, 'size') || 'M';
          const image = str(item, 'image');
          const link = (item.link as LinkValue | undefined) ?? { label: '', href: '' };
          if (!editing && !(kind === 'photo' ? image : kind === 'button' ? link.label && safeHref(link.href) : words)) return null;
          return (
            <div
              key={i}
              className={`${s.piece} ${str(item, 'align') === 'center' ? s.center : ''}`}
              data-piece={i}
              data-kind={kind}
              data-tall={a?.h ? '' : undefined}
              data-ptall={p?.h ? '' : undefined}
              // While a phone piece is first dragged the others are still stacked, so it is shifted, not placed.
              style={{ ...vars(a, p), ...(device === 'phone' && !phone && live?.index === i ? { transform: `translate(${live.dx}px, ${live.dy}px)` } : {}) }}
              onPointerDown={editing ? (e) => down(i, 'move', e) : undefined}
            >
              {kind === 'heading' && <Editable sid={sec.id} path={`pieces.${i}.text`} value={words} as={level === 1 && i === firstHeading ? 'h1' : 'h2'} className={`${site.sectionTitle} ${s[`head${size}`] ?? ''}`} placeholder="Heading" />}
              {kind === 'text' && <Editable sid={sec.id} path={`pieces.${i}.text`} value={words} as="div" mode="rich" className={`${s.words} ${s[`text${size}`] ?? ''}`} pClassName={size === 'EY' ? site.eyebrow : site.body} placeholder="Write here" />}
              {kind === 'button' && (editing
                ? <span className={linkClass(str(item, 'look'))}><Editable sid={sec.id} path={`pieces.${i}.link.label`} value={link.label} placeholder="Button words" /></span>
                : <Link className={linkClass(str(item, 'look'))} href={safeHref(link.href)!}>{link.label}</Link>)}
              {kind === 'photo' && (
                // Stacked, a photo keeps the shape it has on the computer.
                <div className={s.photo} style={desktop[i].h ? { '--ar': `${Math.round((desktop[i].w / 100) * design)} / ${desktop[i].h}` } as CSSProperties : undefined}>
                  {image
                    ? <Image src={image} alt={str(item, 'imageAlt')} fill sizes="(max-width: 960px) 100vw, 60vw" draggable={false} style={{ objectPosition: focusPosition(item.imageFocus) }} />
                    : <span className={s.empty}>Choose a photo in the panel</span>}
                </div>
              )}
              {editing && device && <>
                <button type="button" data-canvas-grip className={s.grip} aria-label={`Move ${kind}`} onPointerDown={(e) => { e.stopPropagation(); down(i, 'move', e); }} onKeyDown={(e) => key(i, 'move', e)}>✥</button>
                <button type="button" data-canvas-grip className={s.size} aria-label={`Resize ${kind}`} onPointerDown={(e) => { e.stopPropagation(); down(i, 'size', e); }} onKeyDown={(e) => key(i, 'size', e)}>↘</button>
                <span className={s.stack} data-arrange-ui>
                  <button type="button" onClick={() => stack(i, 'front')}>To front</button>
                  <button type="button" onClick={() => stack(i, 'back')}>To back</button>
                </span>
              </>}
            </div>
          );
        })}
      </div>
    </>
  );
}
