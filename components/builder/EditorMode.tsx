'use client';

import { useId } from 'react';
import css from './EditorMode.module.css';

const views = [
  // The page editor everyone starts in comes first: from the other three it is the way back.
  ['designer', 'Page editor', 'Usual'],
  ['guided', 'Guided', 'One section'],
  ['page', 'Full canvas', 'Type or move'],
  ['advanced', 'Advanced', 'All settings'],
] as const;
export type Mode = typeof views[number][0];

export default function EditorMode({ name, current, choose, controls, openPages, publication }: {
  controls: React.RefObject<HTMLDivElement | null>;
  openPages?: () => void;
  publication: string;
  name: string; current: Mode; choose: (mode: Mode) => void;
}) {
  const hintId = useId();
  const buttons = (
    <div ref={controls} className={css.views} role="group" aria-label="Editing view">
      {views.map(([id, label, hint]) => id === current ? (
        <strong key={id} aria-current="true" tabIndex={-1} data-view={id}>{label}<small>{hint}</small></strong>
      ) : (
        <button key={id} type="button" aria-label={label} aria-describedby={hintId + id} onClick={() => choose(id)} data-view={id}>
          {label}<small id={hintId + id}>{hint}</small>
        </button>
      ))}
    </div>
  );
  return <>
    <div className={css.heading}>
      <h1 className={css.title}>{openPages
        ? <button type="button" aria-label={`${name}, switch to another page`} onClick={openPages}>{name}<span aria-hidden> ▾</span></button>
        : name}</h1>
      <small>{publication}</small>
    </div>
    {buttons}
  </>;
}
