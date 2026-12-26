'use client';

import Image from 'next/image';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ArrowCounterClockwise, ArrowRight, ArrowsOutCardinal, Eraser, PencilSimple, Plus, X } from '@phosphor-icons/react';
import { useEdit } from '@/components/builder/EditContext';
import Editable from '@/components/builder/Editable';
import { safeHref } from '@/lib/builder/rich-text';
import { BOARD_STUDY_PRINTS, formatPlacement, MAX_BOARD_NOTES, NOTE_SLOTS, type BoardComposition, type BoardMaterial, type BoardNote, type Placement } from './board-compositions';
import {
  BOARD_HEIGHT, BOARD_WIDTH, DEFAULT_PEN, MAX_DRAWING_POINTS, MAX_SAVED_DRAWING_POINTS, MAX_STROKES,
  MAX_STROKE_FRAGMENTS, MAX_STROKE_POINTS, PEN_COLORS, PEN_SIZES,
  eraseBoardStrokes, formatBoardDrawing, readBoardDrawing, readBoardStroke, type BoardPoint, type BoardStroke, type PenColor, type PenSize,
} from './board-ink';
import s from './MovableBoard.module.css';

type Board = { strokes: BoardStroke[]; notes: BoardNote[]; pieces: Record<string, Placement> };
type Target = { id: string; index?: number };
type BoardProps = { composition: BoardComposition; level: 1 | 2; editing: boolean; sectionId: string; backdrop?: ReactNode };
type InkGesture =
  | { tool: 'pen'; pointer: number; stroke: BoardStroke; limit: number }
  | { tool: 'eraser'; pointer: number; original: BoardStroke[]; remaining: BoardStroke[]; last: BoardPoint };
type InkUndo = { before: BoardStroke[]; after: string; tool: InkGesture['tool'] };

const keys: Record<string, BoardPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const penColors = Object.keys(PEN_COLORS) as PenColor[];
const penSizes = Object.keys(PEN_SIZES) as PenSize[];
const sizeLabels: Record<PenSize, string> = { fine: 'Fine', medium: 'Medium', bold: 'Bold' };
const printSources = new Map([...BOARD_STUDY_PRINTS].map(([photo, svg]) => [svg, photo]));
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const position = (x: number, y: number): Placement => ({ x: clamp(x, 0, 100), y: clamp(y, 0, 100) });

function initialBoard(composition: BoardComposition): Board {
  return { strokes: [], pieces: {}, notes: composition.notes };
}

function storedBoard(key: string, composition: BoardComposition, version: string): Board {
  const defaults = initialBoard(composition);
  try {
    const board = JSON.parse(localStorage.getItem(key) ?? 'null') as (Partial<Board> & { version?: string }) | null;
    if (!board || board.version !== version || !Array.isArray(board.notes) || !Array.isArray(board.strokes)) return defaults;
    const notes = board.notes.filter((note) => note && typeof note.id === 'string' && typeof note.text === 'string' && Number.isFinite(note.x) && Number.isFinite(note.y))
      .slice(0, MAX_BOARD_NOTES).map((note) => ({ id: note.id, text: note.text.slice(0, 200), ...position(note.x, note.y) }));
    const pieces: Board['pieces'] = Object.fromEntries([...composition.pieces, ...composition.notes, ...notes].flatMap(({ id }) => {
      const saved = board.pieces?.[id];
      return saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? [[id, position(saved.x, saved.y)]] : [];
    }));
    return {
      pieces,
      notes,
      strokes: board.strokes.slice(-MAX_STROKE_FRAGMENTS).map(readBoardStroke).filter((stroke) => stroke !== null),
    };
  } catch {
    return defaults;
  }
}

function placed(at: Placement, tilt: number): CSSProperties {
  return { '--piece-x': `${at.x}%`, '--piece-y': `${at.y}%`, '--tilt': `${tilt}deg` } as CSSProperties;
}

function Stroke({ stroke: { points, color, size } }: { stroke: BoardStroke }) {
  // A minimum segment makes a tap leave a dot, just like a short line with round caps.
  const line = points.length === 1 ? [...points, [points[0][0] + .01, points[0][1]]] : points;
  return <polyline points={line.map(([x, y]) => `${x},${y}`).join(' ')} data-pen-color={color} strokeWidth={PEN_SIZES[size]} />;
}

function Sketch({ material }: { material: BoardMaterial }) {
  return material === 'chalkboard' ? (
    <svg className={s.sketch} viewBox="0 0 185 126" aria-hidden="true">
      <path d="M19 84c18-3 19-20 37-22 12-1 22 9 26 19-15 9-19 25-40 24-13-1-17-11-23-21Z" fill="none" stroke="#544661" strokeWidth="2.3" strokeLinejoin="round" />
      <path d="m76 76 25-20 49-37c7-5 14-3 15 1 1 5-7 12-15 18l-54 43-15 6" fill="none" stroke="#544661" strokeWidth="3.3" strokeLinecap="round" />
      <path d="M21 86c13 8 22 7 35 2-10 11-22 14-35-2Z" fill="#8c64af" />
      <path d="M60 102c17-15 31-11 43-5M108 83c15-11 31-9 47-5" fill="none" stroke="#ad80c9" strokeWidth="5" strokeLinecap="round" opacity=".7" />
      <path d="M41 54v-15m-7 8h14M134 101v-13m-6 7h12" stroke="#9255a0" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  ) : (
    <svg className={s.sketch} viewBox="0 0 185 126" aria-hidden="true">
      <path d="M28 92 32 49 91 28 153 51 149 93 90 113Z" fill="#dce7fe" stroke="#455c9a" strokeWidth="2.7" strokeLinejoin="round" />
      <path d="m31 49 58 23 63-21M89 72l1 41M32 72l118-1" fill="none" stroke="#455c9a" strokeWidth="2.3" strokeLinejoin="round" />
      <path d="m23 109 55 15m-43-20-9 7m45 6 7 7M159 51l15-12m-8 0h8v9" stroke="#cb5b53" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M63 25c1-7 11-8 14-3l4 11" fill="none" stroke="#cb5b53" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export default function MovableBoard(props: BoardProps) {
  const { editing, composition: { material, notes, pieces } } = props;
  // A visitor's arrangement applies to the set of pieces they started with.
  // The SVG edition of the same sample print shares its saved arrangement.
  const version = editing ? '' : JSON.stringify([material, notes, pieces.map((piece) =>
    piece.kind === 'photo' ? { ...piece, image: printSources.get(piece.image) ?? piece.image } : piece)]);
  return <BoardSurface key={version} {...props} version={version} />;
}

function BoardSurface({ composition, level, editing, sectionId, version, backdrop }: BoardProps & { version: string }) {
  const { material, visitor } = composition;
  const edit = useEdit();
  const canDraw = editing ? Boolean(edit) : visitor.draw;
  const canMove = editing || visitor.move;
  const canEditNotes = !editing && visitor.editNotes;
  const canResetLayout = !editing && canMove;
  const [preset] = useState(composition);
  const [board, setBoard] = useState(() => initialBoard(preset));
  const [storageKey, setStorageKey] = useState<string>();
  const [selectedTool, setTool] = useState<InkGesture['tool']>();
  const [color, setColor] = useState<PenColor>(DEFAULT_PEN.color);
  const [size, setSize] = useState<PenSize>(DEFAULT_PEN.size);
  const [drawing, setDrawing] = useState<BoardStroke>();
  const [erasure, setErasure] = useState<BoardStroke[]>();
  const [eraseAtLimit, setEraseAtLimit] = useState(false);
  const [inkHistory, setInkHistory] = useState<InkUndo[]>([]);
  const [pendingInk, setPendingInk] = useState<{ before: string; strokes: BoardStroke[] }>();
  const [raised, setRaised] = useState<string>();
  const [live, setLive] = useState<{ id: string; at: Placement }>();
  const surface = useRef<SVGSVGElement>(null);
  const active = useRef<InkGesture | null>(null);
  const drag = useRef<{ target: Target; pointer: number; offset: BoardPoint; last?: Placement } | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const instructions = useId();
  const notes = canEditNotes ? board.notes : composition.notes;
  const savedInk = useMemo(() => readBoardDrawing(composition.drawing) ?? [], [composition.drawing]);
  // Keep the new mark visible while the editor sends the updated draft back to its iframe.
  if (pendingInk && pendingInk.before !== composition.drawing) setPendingInk(undefined);
  const authorInk = pendingInk?.strokes ?? savedInk;
  const drawingRoom = MAX_DRAWING_POINTS - authorInk.reduce((count, stroke) => count + stroke.points.length, 0);
  const drawingFull = editing && (authorInk.length >= MAX_STROKES || drawingRoom <= 0);
  const editableInk = editing ? authorInk : board.strokes;
  const inkKey = useMemo(() => formatBoardDrawing(editableInk), [editableInk]);
  const undoIndex = inkHistory.findLastIndex((entry) => entry.after === inkKey);
  const undo = inkHistory[undoIndex];
  const tool = canDraw ? selectedTool : undefined;
  const inking = !!tool;

  useEffect(() => {
    if (editing) return;
    const key = `publish:board:v1:${window.location.pathname}:${sectionId}`;
    // Restore after hydration so the page can render the authored arrangement on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBoard(storedBoard(key, preset, version));
    setStorageKey(key);
  }, [editing, preset, sectionId, version]);

  useEffect(() => {
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify({ ...board, version })); } catch {}
    }
    if (pendingFocus.current) {
      document.getElementById(pendingFocus.current)?.focus({ preventScroll: true });
      pendingFocus.current = null;
    }
  }, [board, storageKey, version]);

  function surfacePoint(x: number, y: number): BoardPoint {
    const box = surface.current!.getBoundingClientRect();
    return [clamp((x - box.left) / box.width, 0, 1), clamp((y - box.top) / box.height, 0, 1)];
  }

  function drawingPoint(event: PointerEvent<Element>): BoardPoint {
    const [x, y] = surfacePoint(event.clientX, event.clientY);
    return [Math.round(x * BOARD_WIDTH), Math.round(y * BOARD_HEIGHT)];
  }

  function saveInk(strokes: BoardStroke[], value: string) {
    if (!canDraw || value === inkKey || pendingInk) return false;
    if (editing) {
      if (!edit) return false;
      setPendingInk({ before: composition.drawing, strokes });
      edit.onEdit(sectionId, 'drawing', value, true);
    } else {
      setBoard((state) => ({ ...state, strokes }));
    }
    return true;
  }

  function commitInk(strokes: BoardStroke[], applied: InkGesture['tool']) {
    const after = formatBoardDrawing(strokes);
    if (saveInk(strokes, after)) {
      setInkHistory((history) => [...history, { before: editableInk, after, tool: applied }].slice(-20));
    }
  }

  function undoStroke() {
    const strokes = undo?.before ?? editableInk.slice(0, -1);
    if (saveInk(strokes, formatBoardDrawing(strokes))) setInkHistory((history) => history.slice(0, Math.max(0, undoIndex)));
  }

  function sweep(strokes: BoardStroke[], from: BoardPoint, to: BoardPoint) {
    const { width, height } = surface.current!.getBoundingClientRect();
    const clipped = eraseBoardStrokes(strokes, from, to, [width / BOARD_WIDTH, height / BOARD_HEIGHT]);
    if (clipped === strokes) return strokes;
    const tooDetailed = clipped.length > MAX_STROKE_FRAGMENTS
      || (editing && clipped.reduce((total, stroke) => total + stroke.points.length, 0) > MAX_SAVED_DRAWING_POINTS);
    setEraseAtLimit(tooDetailed);
    return tooDetailed ? strokes : clipped;
  }

  function beginStroke(event: PointerEvent<SVGSVGElement>) {
    if (!tool || event.button !== 0 || active.current || pendingInk || (tool === 'pen' && drawingFull)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = drawingPoint(event);
    if (tool === 'eraser') {
      setEraseAtLimit(false);
      const remaining = sweep(editableInk, point, point);
      active.current = { tool, pointer: event.pointerId, original: editableInk, remaining, last: point };
      setErasure(remaining);
      return;
    }
    const limit = editing ? Math.min(drawingRoom, MAX_STROKE_POINTS) : MAX_STROKE_POINTS;
    const stroke = { points: [point], color, size };
    active.current = { tool, pointer: event.pointerId, stroke, limit };
    setDrawing(stroke);
  }

  function extendStroke(event: PointerEvent<SVGSVGElement>) {
    const gesture = active.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const point = drawingPoint(event);
    if (gesture.tool === 'eraser') {
      const remaining = sweep(gesture.remaining, gesture.last, point);
      gesture.last = point;
      if (remaining !== gesture.remaining) {
        gesture.remaining = remaining;
        setErasure(remaining);
      }
      return;
    }
    const { stroke, limit } = gesture;
    if (stroke.points.length >= limit) return;
    const last = stroke.points[stroke.points.length - 1];
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < 2) return;
    gesture.stroke = { ...stroke, points: [...stroke.points, point] };
    setDrawing(gesture.stroke);
  }

  function finishStroke(event: PointerEvent<SVGSVGElement>) {
    const gesture = active.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    active.current = null;
    if (event.type === 'pointerup') {
      if (gesture.tool === 'eraser' && gesture.original === editableInk) {
        const remaining = sweep(gesture.remaining, gesture.last, drawingPoint(event));
        if (remaining !== editableInk) commitInk(remaining, gesture.tool);
      } else if (gesture.tool === 'pen' && !drawingFull) {
        const stroke = editing ? { ...gesture.stroke, points: gesture.stroke.points.slice(0, drawingRoom) } : gesture.stroke;
        commitInk([...editableInk, stroke].slice(-MAX_STROKE_FRAGMENTS), gesture.tool);
      }
    }
    setDrawing(undefined);
    setErasure(undefined);
  }

  function changeNote(id: string, text: string) {
    if (!canEditNotes) return;
    setBoard((state) => ({ ...state, notes: state.notes.map((note) => note.id === id ? { ...note, text } : note) }));
  }

  function removeNote(id: string) {
    if (!canEditNotes) return;
    setBoard((state) => {
      const pieces = { ...state.pieces };
      delete pieces[id];
      return { ...state, pieces, notes: state.notes.filter((note) => note.id !== id) };
    });
  }

  function addNote() {
    if (!canEditNotes || board.notes.length >= MAX_BOARD_NOTES) return;
    const id = crypto.randomUUID();
    pendingFocus.current = `${instructions}-${id}`;
    setRaised(id);
    const at = noteSlot(board.notes.length);
    setBoard((state) => ({ ...state, notes: [...state.notes, { id, ...at, text: '' }].slice(0, MAX_BOARD_NOTES) }));
  }

  function noteSlot(index: number): Placement {
    const slot = (index - composition.notes.length) % NOTE_SLOTS.length;
    return NOTE_SLOTS[(slot + NOTE_SLOTS.length) % NOTE_SLOTS.length];
  }

  function startingNotePosition(note: BoardNote, index: number): Placement {
    return composition.notes.find((item) => item.id === note.id) ?? noteSlot(index);
  }

  function notePosition(note: BoardNote, index: number): Placement {
    if (!canMove) return startingNotePosition(note, index);
    if (live?.id === note.id) return live.at;
    if (editing) return note;
    const savedNote = canEditNotes ? note : board.notes.find((item) => item.id === note.id);
    return board.pieces[note.id] ?? savedNote ?? note;
  }

  function moveTo(target: Target, at: Placement) {
    if (!canMove) return;
    if (editing) {
      if (target.index !== undefined) edit?.onEdit(sectionId, `pieces.${target.index}.position`, formatPlacement(at));
    } else {
      setBoard((state) => ({ ...state, pieces: { ...state.pieces, [target.id]: at } }));
    }
  }

  /** Use the painted center. A piece near an edge can be clamped in its new viewport. */
  function pieceCenter(handle: HTMLButtonElement): BoardPoint {
    const box = handle.closest('[data-board-piece]')!.getBoundingClientRect();
    return surfacePoint(box.left + box.width / 2, box.top + box.height / 2);
  }

  function beginDrag(event: PointerEvent<HTMLButtonElement>, target: Target) {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [x, y] = surfacePoint(event.clientX, event.clientY);
    const [centerX, centerY] = pieceCenter(event.currentTarget);
    drag.current = { target, pointer: event.pointerId, offset: [centerX - x, centerY - y] };
    setRaised(target.id);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const [x, y] = surfacePoint(event.clientX, event.clientY);
    const at = position((x + current.offset[0]) * 100, (y + current.offset[1]) * 100);
    current.last = at;
    setLive({ id: current.target.id, at });
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.type === 'pointerup' && current.last) moveTo(current.target, current.last);
    setLive(undefined);
  }

  function nudge(event: KeyboardEvent<HTMLButtonElement>, target: Target) {
    const delta = Object.hasOwn(keys, event.key) ? keys[event.key] : undefined;
    if (!delta) return;
    event.preventDefault();
    const [x, y] = pieceCenter(event.currentTarget);
    const step = event.shiftKey ? 5 : 1;
    setRaised(target.id);
    moveTo(target, position(x * 100 + delta[0] * step, y * 100 + delta[1] * step));
  }

  function dragHandlers(target: Target) {
    return {
      'aria-describedby': instructions,
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => beginDrag(event, target),
      onPointerMove: moveDrag,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => nudge(event, target),
    };
  }

  function resetLayout() {
    if (!canResetLayout) return;
    setRaised(undefined);
    setBoard((state) => ({
      ...state,
      pieces: {},
      notes: state.notes.map((note, index) => {
        const at = startingNotePosition(note, index);
        return { ...note, x: at.x, y: at.y };
      }),
    }));
  }

  const Heading = level === 1 ? 'h1' : 'h2';
  const href = safeHref(composition.action.href);
  const titleId = `${instructions}-title`;
  const shownAuthorInk = editing && erasure ? erasure : authorInk;
  const shownVisitorInk = !editing && canDraw ? erasure ?? board.strokes : [];
  const canUndo = !!undo || editableInk.length > 0;
  const showNoteTools = canMove || canEditNotes;
  return (
    <section className={s.board} data-material={material} aria-labelledby={titleId}>
      <div className={s.surface} data-board-surface="">
        {backdrop}
        <div className={s.copy}>
          <Heading id={titleId}>
            <Editable sid={sectionId} path="title" value={composition.title} placeholder="Heading" />
            {(composition.accent || editing) && (
              <> <Editable sid={sectionId} path="accent" value={composition.accent} as="em" placeholder="Emphasized line" /></>
            )}
          </Heading>
          {(composition.intro || editing) && <Editable sid={sectionId} path="intro" value={composition.intro} as="p" mode="multi" placeholder="Text under the heading" />}
          {composition.action.label && href && (
            <a className={s.action} href={href}>
              <Editable sid={sectionId} path="action.label" value={composition.action.label} />
              {' '}<ArrowRight size={17} aria-hidden="true" />
            </a>
          )}
        </div>
        <svg
          ref={surface} className={s.ink} data-inking={inking || undefined} data-tool={tool} data-no-drag={inking || undefined}
          viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true"
          onPointerDown={beginStroke} onPointerMove={extendStroke}
          onPointerUp={finishStroke} onPointerCancel={finishStroke} onLostPointerCapture={finishStroke}
        >
          {shownAuthorInk.length > 0 && <g data-authored-ink="">
            {shownAuthorInk.map((stroke, index) => <Stroke key={index} stroke={stroke} />)}
          </g>}
          {shownVisitorInk.map((stroke, index) => <Stroke key={index} stroke={stroke} />)}
          {inking && drawing && <Stroke stroke={drawing} />}
        </svg>
        {composition.pieces.map((piece) => {
          const at = canMove ? (live?.id === piece.id ? live.at : board.pieces[piece.id] ?? piece.position) : piece.position;
          const artwork = (
            <>
              {piece.kind === 'photo' && (
                <span className={s.print}>{piece.image
                  ? <Image src={piece.image} alt={canMove ? '' : piece.label} fill sizes="(max-width: 600px) 33vw, 18vw" style={{ objectPosition: piece.focus }} draggable={false} />
                  : editing && <span className={s.photoPlaceholder}>Add a photo</span>}</span>
              )}
              {piece.kind === 'sketch' && <Sketch material={material} />}
              {piece.kind === 'checklist' && (
                <span className={s.checklist} aria-hidden={canMove || undefined}>
                  <strong>{piece.title}</strong>
                  {piece.lines.map((line, index) => <span key={index}>{line}</span>)}
                </span>
              )}
            </>
          );
          return (
            <div key={piece.id} data-board-piece={piece.id} data-kind={piece.kind} data-raised={(canMove && raised === piece.id) || undefined}
              className={s.piece} style={placed(at, piece.tilt)}>
              {canMove ? (
                <button type="button" className={s.artifact} aria-label={`Move ${piece.label}`}
                  aria-description={piece.kind === 'checklist' ? piece.lines.join(', ') : undefined}
                  {...dragHandlers({ id: piece.id, index: piece.index })}>
                  {artwork}
                </button>
              ) : <div className={s.artifact}>{artwork}</div>}
              {backdrop && canMove && !editing && <span className={s.pieceLabel} aria-hidden="true">{piece.label}</span>}
            </div>
          );
        })}
        {notes.map((note, index) => (
          <div
            key={note.id} className={`${s.piece} ${s.note}`}
            data-board-piece={note.id} data-kind="note" data-raised={(showNoteTools && raised === note.id) || undefined}
            data-note-tools={showNoteTools || undefined}
            style={placed(notePosition(note, index), index % 2 ? 8 : -7)}
          >
            {showNoteTools && <div className={s.noteTools}>
              {canMove && <button type="button" className={s.handle} aria-label={`Move sticky note ${index + 1}`} {...dragHandlers({ id: note.id, index: note.index })}>
                <ArrowsOutCardinal size={15} aria-hidden="true" />
              </button>}
              {canEditNotes && <button type="button" aria-label={`Remove sticky note ${index + 1}`} onClick={() => removeNote(note.id)}>
                <X size={14} aria-hidden="true" />
              </button>}
            </div>}
            {editing
              ? <Editable sid={sectionId} path={`pieces.${note.index}.text`} value={note.text} as="div" mode="multi" className={s.noteText} placeholder="Write a note" />
              : canEditNotes
                ? <textarea id={`${instructions}-${note.id}`} aria-label={`Sticky note ${index + 1}`} maxLength={200} value={note.text}
                    onChange={(event) => changeNote(note.id, event.target.value)} placeholder="Write a note" />
                : <p className={s.noteText}>{note.text}</p>}
          </div>
        ))}
        {(canMove || canDraw || canEditNotes) && <div className={s.tools}>
          {(tool || canMove) && <p id={instructions}>
            {!inking && <ArrowsOutCardinal size={15} aria-hidden="true" />}
            {tool === 'eraser' && (eraseAtLimit ? 'The drawing has reached its limit. Try erasing a longer section.' : 'Swipe over the part you want to erase.')}
            {tool === 'pen' && (drawingFull ? 'Drawing is full. Erase a stroke to make room.' : 'Draw on the board.')}
            {!tool && (editing ? 'Set starting positions by dragging or using the arrow keys.' : 'Drag a piece or move it with the arrow keys.')}
          </p>}
          {(canEditNotes || canDraw || canResetLayout) && <div role="group" aria-label="Board tools">
            {canEditNotes && <button type="button" onClick={addNote} disabled={board.notes.length >= MAX_BOARD_NOTES}>
              <Plus size={16} aria-hidden="true" /> Add note
            </button>}
            {canDraw && <button type="button" aria-pressed={inking} onClick={() => setTool(inking ? undefined : 'pen')}>
              <PencilSimple size={16} aria-hidden="true" /> Draw
            </button>}
            {inking && (
              <button type="button" aria-pressed={tool === 'eraser'} onClick={() => setTool(tool === 'eraser' ? 'pen' : 'eraser')}>
                <Eraser size={16} aria-hidden="true" /> Eraser
              </button>
            )}
            {canDraw && (inking || canUndo) && (
              <button type="button" onClick={undoStroke} disabled={!canUndo || !!pendingInk}>
                <ArrowCounterClockwise size={16} aria-hidden="true" /> {undo?.tool === 'eraser' ? 'Undo erase' : 'Undo stroke'}
              </button>
            )}
            {canResetLayout && <button type="button" onClick={resetLayout}>Reset layout</button>}
          </div>}
          {inking && <div className={s.palette}>
            <div role="group" aria-label="Pen color">
              {penColors.map((option) => (
                <button key={option} type="button" className={s.penOption} aria-label={PEN_COLORS[option]} title={PEN_COLORS[option]}
                  aria-pressed={tool === 'pen' && color === option} onClick={() => { setColor(option); setTool('pen'); }}>
                  <span className={s.swatch} data-pen-color={option} />
                </button>
              ))}
            </div>
            <div role="group" aria-label="Pen size">
              {penSizes.map((option) => (
                <button key={option} type="button" className={s.penOption} aria-label={sizeLabels[option]} title={sizeLabels[option]}
                  aria-pressed={tool === 'pen' && size === option} onClick={() => { setSize(option); setTool('pen'); }}>
                  <span className={s.weight} style={{ height: PEN_SIZES[option] }} />
                </button>
              ))}
            </div>
          </div>}
        </div>}
      </div>
    </section>
  );
}
