'use client';

// Keys and presses on the owner board, the way other apps behave: Esc closes the section you are in (and puts the focus
// on its heading); Ctrl/Cmd+Enter in a message box copies it (components/owner/CopyButton.tsx listens for that).
import { useEffect } from 'react';

export default function BoardKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const open = (document.activeElement as HTMLElement | null)?.closest('details[open]') as HTMLDetailsElement | null;
      if (!open) return;
      open.open = false;
      (open.querySelector(':scope > summary') as HTMLElement | null)?.focus();
    };
    // A press answers at once: the pressed button says what is happening, and its card's buttons wait,
    // so a second press can't send the same change twice while the server answers.
    const onSubmit = (e: SubmitEvent) => {
      const btn = e.submitter as HTMLButtonElement | null;
      if (!btn) return;
      const busy = btn.dataset.busy;
      if (busy) btn.textContent = busy;
      btn.setAttribute('aria-busy', 'true');
      const card = btn.closest('li') ?? btn.closest('form');
      setTimeout(() => card?.querySelectorAll('button').forEach((b) => (b.disabled = true)), 0);
    };
    // Back from another page (the browser's cache): no press is waiting any more, so the buttons wake up.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('submit', onSubmit);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('submit', onSubmit);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);
  return null;
}
