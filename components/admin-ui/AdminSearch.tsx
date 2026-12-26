'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { searchAdmin, type AdminSearchItem } from '@/lib/admin-search';
import { startLook } from '@/lib/owner-look';
import { REVEAL_EVENT } from './RevealOnHash';
import styles from './AdminSearch.module.css';

/**
 * "Find anything": one box for every page, setting and action of this admin, opened from the top bar or with
 * Ctrl/Cmd+K. It is a modal <dialog> (the browser keeps focus inside, closes it on Escape and gives focus back)
 * holding a combobox: the arrows move through the results, Enter opens one. Every result is a real link, so
 * leaving a page with unsaved work still asks first (useUnsaved).
 */
export default function AdminSearch({ items }: { items: AdminSearchItem[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const results = open ? searchAdmin(items, query) : [];

  function show() {
    // Drawn before it opens, and focused in the same press, so a phone brings its keyboard up.
    flushSync(() => { setQuery(''); setActive(0); setOpen(true); });
    dialog.current?.showModal();
    input.current?.focus();
  }
  function hide() {
    dialog.current?.close();
    setOpen(false);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (dialog.current?.open) {
        e.preventDefault();
        hide();
        return;
      }
      // The full-screen page editor hides the top bar and saves before it lets you leave: not from here.
      // Another open window (the menu, a question) is answered first.
      if (document.querySelector('[data-page-editor], dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      show();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, id]);

  function picked(item: AdminSearchItem) {
    if (item.href === '/') startLook({ href: window.location.pathname + window.location.search, to: 'where you were' });
    hide();
    const part = item.href.split('#')[1];
    // Already on that screen, a link to a part of it changes nothing by itself: ask the screen to show the part.
    if (part) setTimeout(() => window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: part })), 0);
  }

  return (
    <>
      <button type="button" className={styles.trigger} aria-label="Find anything" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title="Find anything (Ctrl+K or ⌘K)" onClick={show}>
        <MagnifyingGlass size={20} weight="bold" aria-hidden="true" />
        <span className={styles.triggerWord} aria-hidden="true">Find</span>
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-label="Find anything"
        onClose={() => setOpen(false)}
        // A press beside the box, on the dimmed page, closes it. Not one that began inside, such as selecting the words.
        onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget; }}
        onClick={(e) => { if (e.target === e.currentTarget && pressedOutside.current) hide(); }}
      >
        {open && (
          <div className={styles.box}>
            <div className={styles.top}>
              <MagnifyingGlass size={20} aria-hidden="true" />
              <input
                ref={input}
                className={styles.input}
                type="text"
                role="combobox"
                aria-label="Find a page, setting or action"
                aria-expanded={results.length > 0}
                aria-controls={`${id}-list`}
                aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
                aria-autocomplete="list"
                placeholder="Try “opening hours” or “logo”"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (results.length) setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    document.getElementById(`${id}-${active}`)?.click();
                  }
                }}
              />
              <button type="button" className={styles.close} onClick={hide} aria-label="Close">
                <X size={20} weight="bold" aria-hidden="true" />
              </button>
            </div>
            <ul className={styles.list} id={`${id}-list`} role="listbox" aria-label={query.trim() ? 'Results' : 'Often used'}>
              {results.map((r, i) => (
                <li key={r.href} role="presentation">
                  <Link
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    tabIndex={-1}
                    className={styles.result}
                    href={r.href}
                    onClick={() => picked(r)}
                    onPointerMove={() => setActive(i)}
                  >
                    <span>{r.label}</span>
                    <small>{r.hint}</small>
                  </Link>
                </li>
              ))}
            </ul>
            {!results.length && (
              <p className={styles.none}>
                Nothing found for “{query.trim()}”. Try another word, or look in <Link href="/admin/help" onClick={hide}>Help</Link>.
              </p>
            )}
            <p className="sr-only" role="status">{query.trim() ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : ''}</p>
          </div>
        )}
      </dialog>
    </>
  );
}
