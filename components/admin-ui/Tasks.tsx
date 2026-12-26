'use client';

import { Children, useId, useRef, useState, type ReactNode } from 'react';
import Choices from './Choices';
import styles from './Choices.module.css';

/** Each task gets a panel. Keep it mounted so switching tasks preserves drafts and uploads. */
export default function Tasks({
  label,
  names,
  notes,
  drillIn,
  hideChoices,
  children,
  active,
  initialIndex = 0,
  onChange,
}: {
  label: string;
  notes?: string[];
  drillIn?: boolean;
  hideChoices?: boolean;
  names: [string, string] | [string, string, string];
  children: ReactNode;
  active?: number;
  initialIndex?: number;
  onChange?: (index: number) => void;
}) {
  const [local, setLocal] = useState(initialIndex);
  const current = active ?? local;
  const select = onChange ?? setLocal;
  const id = useId();
  const parts = Children.toArray(children);
  const invalid = useRef(false);
  return (
    <div className={styles.tasks}>
      {drillIn && current !== -1 && (
        <button type="button" className={styles.returnToList} onClick={() => select(-1)}>← Back to all choices</button>
      )}
      <div hidden={hideChoices || (drillIn && current !== -1)} className={drillIn ? styles.drill : styles.options} role="group" aria-label={label}>
        {names.map((name, i) => (
          <button key={i} id={id + '-tab-' + i} aria-controls={id + '-task-' + i} type="button" aria-pressed={drillIn ? undefined : current === i} onClick={() => select(i)}>
            {name}{notes?.[i] && <small aria-hidden="true">{notes[i]}</small>}
          </button>
        ))}
      </div>
      {parts.map((part, i) => (
        <div
          key={i}
          className={styles.task}
          hidden={current !== i}
          id={id + '-task-' + i}
          role="group"
          aria-labelledby={id + '-tab-' + i}
          onInvalidCapture={(e) => {
            // Native form validation cannot focus a field in a hidden task.
            if (invalid.current) {
              e.preventDefault();
              return;
            }
            invalid.current = true;
            const field = e.target;
            if (i !== current) {
              e.preventDefault();
              select(i);
            }
            requestAnimationFrame(() => {
              invalid.current = false;
              if (i !== current && field instanceof HTMLElement) {
                field.focus();
                if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)
                  field.reportValidity();
              }
            });
          }}
        >
          {part}
        </div>
      ))}
    </div>
  );
}

/** A short named choice, with search for longer menus. No raw identifiers on screen. */
export function Picker({
  label,
  options,
  value,
  onChange,
  disabled,
  action,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  action?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.value === value)?.label;
  const filtered = options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()));
  function close() {
    setOpen(false);
    setQuery('');
    trigger.current?.focus();
  }
  return (
    <div
      className={styles.picker}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        className={action ? styles.insertAction : undefined}
        aria-label={action ? label : undefined}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {action ? (
          <span>{action}</span>
        ) : (
          <>
            <span>
              {label}
              <strong>{current}</strong>
            </span>
            <span>{open ? 'Close' : current ? 'Change' : 'Choose'}</span>
          </>
        )}
      </button>
      {open && (
        <div role="group" aria-label={label}>
          {options.length > 6 && (
            <input
              type="search"
              placeholder="Find by name"
              aria-label={'Find ' + label}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
            />
          )}
          {filtered.length ? (
            <Choices key={query} noun={label.toLowerCase() + ' options'} initialIndex={filtered.findIndex((o) => o.value === value)}>
              {filtered.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={o.value === value}
                  onClick={() => {
                    onChange(o.value);
                    close();
                  }}
                >
                  {o.label}
                </button>
              ))}
            </Choices>
          ) : (
            <p>No matches. Try a shorter name.</p>
          )}
        </div>
      )}
    </div>
  );
}
