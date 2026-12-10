'use client';

// "Copy message" on publiSH's /admin: puts the ready-to-send text on the clipboard. If the browser refuses
// (an insecure page, a blocked permission) the text is selected in its box instead, so Ctrl+C still works.
// Ctrl/Cmd+Enter in its box copies too, as "send" does in other apps. The board remembers, on this browser,
// when this exact text was last copied ("Copied Dec 9"), so the owner can tell which messages went out;
// a new message (other words) starts fresh. Browser storage is a convenience: without it nothing breaks.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

const key = (targetId: string, text: string) => {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return `owner-copied:${targetId}:${h}`;
};
const readCopied = (k: string): string | null => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
// Copies made in this tab or another one wake every button that shows a date.
const subscribe = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  window.addEventListener('owner-copied', onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener('owner-copied', onChange);
  };
};
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function CopyButton({ text, targetId, className, children, remember = false }: { text: string; targetId: string; className?: string; children: React.ReactNode; remember?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'select'>('idle');
  const storeKey = key(targetId, text);
  // Read from the browser only (the server renders no date), so nothing differs at hydration.
  const last = useSyncExternalStore(subscribe, () => (remember ? readCopied(storeKey) : null), () => null);
  const copyRef = useRef<() => void>(() => {});
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      if (remember) {
        try {
          window.localStorage.setItem(storeKey, new Date().toISOString());
          window.dispatchEvent(new Event('owner-copied'));
        } catch {
          /* private window or blocked storage: the button still copied */
        }
      }
    } catch {
      const box = document.getElementById(targetId) as HTMLTextAreaElement | null;
      box?.focus();
      box?.select();
      setState('select');
    }
    setTimeout(() => setState('idle'), 2500);
  }
  // The key handler below always calls the latest copy (its text can change), set after each render.
  useEffect(() => {
    copyRef.current = copy;
  });
  useEffect(() => {
    const box = document.getElementById(targetId);
    if (!box) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        copyRef.current();
      }
    };
    box.addEventListener('keydown', onKey);
    return () => box.removeEventListener('keydown', onKey);
  }, [targetId]);
  return (
    <span>
      <button type="button" className={className} onClick={copy} title="Or press Ctrl+Enter (⌘+Enter) in the box">
        {state === 'copied' ? 'Copied' : state === 'select' ? 'Selected: press Ctrl+C' : children}
      </button>
      {remember && last && state === 'idle' && <span style={{ fontSize: '0.8125rem', marginLeft: 10, opacity: 0.75 }}>✓ Copied {day(last)}</span>}
    </span>
  );
}
