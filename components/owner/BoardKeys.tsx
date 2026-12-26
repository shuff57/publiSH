'use client';

// Keys and presses on the owner board, the way other apps behave: Esc closes the section you are in (and puts the focus
// on its heading); Ctrl/Cmd+Enter in a message box copies it (components/owner/CopyButton.tsx listens for that); a card's
// Next chip opens the fold it points at (jumpTo).
import { useEffect } from 'react';

/** The board's phone width: the same as OwnerAdmin.module.css's `@media (max-width: 640px)`. */
export const PHONE_QUERY = '(max-width: 640px)';
/** A card's "Login and details" fold (OwnerAdmin.tsx): a fold on a phone, open rows on a wider screen. */
export const INFO_FOLD = 'details[data-fold="info"]';
/** A card's message fold (OwnerAdmin.tsx MessagePanel). The server opens it on every card whose Next step is the message. */
export const MESSAGE_FOLD = 'details[data-fold="message"]';
/** On a phone the open ones close, all but the board's lead card (the most urgent one) and a just-finished change. */
export const PHONE_SHUT = `${MESSAGE_FOLD}[open]:not([data-keep])`;
/** Marks a message the phone closed, so a wider screen opens it again as the server sent it. */
const SHUT_MARK = 'data-phone-shut';

/**
 * Phone length: a phone shows one open message, the lead card's; the others close with "Not sent" on their summary.
 * Wider than a phone the ones it closed open again. Without script every urgent message stays open, as before.
 */
export function fitMessages(phone: boolean, doc: Document = document) {
  if (phone) {
    doc.querySelectorAll<HTMLDetailsElement>(PHONE_SHUT).forEach((d) => {
      d.open = false;
      d.setAttribute(SHUT_MARK, '');
    });
  } else {
    doc.querySelectorAll<HTMLDetailsElement>(`${MESSAGE_FOLD}[${SHUT_MARK}]`).forEach((d) => {
      d.open = true;
      d.removeAttribute(SHUT_MARK);
    });
  }
}

/** The section Esc closes: on a wider screen the info rows are not a fold (no summary), so Esc passes over them. */
export const escapeTarget = (phone: boolean) => (phone ? 'details[open]' : 'details[open]:not([data-fold="info"])');

/**
 * A card's Next chip (OwnerAdmin.tsx Steps) is a link to the fold or stage form that does the step. A browser does not
 * reliably open a closed <details> for a #fragment (nor answer a second click on the same one), so this does: it opens
 * every fold around the target and the target itself when it is a fold, brings it into view and puts the focus on its
 * summary, or on a stage form's first box or button (Make it live's first tick). Without script the link still jumps to
 * the place. Returns false when there is no such target.
 */
export function jumpTo(id: string, doc: Document = document): boolean {
  const target = doc.getElementById(id);
  if (!target) return false;
  for (let d = target.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
  if (target instanceof HTMLDetailsElement) target.open = true;
  target.scrollIntoView({ block: 'center' });
  const focus = target instanceof HTMLDetailsElement ? target.querySelector<HTMLElement>(':scope > summary') : target.querySelector<HTMLElement>('input:not([type="hidden"]):not([disabled]), button:not([disabled])');
  focus?.focus({ preventScroll: true });
  return true;
}

export default function BoardKeys() {
  useEffect(() => {
    // The info rows: open on a wider screen (whatever the server sent), and closed again when the screen narrows to a phone.
    // On a phone at load they stay as the server sent them (closed, or open after their own finish).
    const phone = window.matchMedia(PHONE_QUERY);
    const folds = () => document.querySelectorAll<HTMLDetailsElement>(INFO_FOLD);
    if (!phone.matches) folds().forEach((d) => (d.open = true));
    fitMessages(phone.matches);
    const onWidth = (e: MediaQueryListEvent) => {
      folds().forEach((d) => (d.open = !e.matches));
      fitMessages(e.matches);
    };
    phone.addEventListener('change', onWidth);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const open = (document.activeElement as HTMLElement | null)?.closest(escapeTarget(phone.matches)) as HTMLDetailsElement | null;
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
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[data-jump]') as HTMLAnchorElement | null;
      const id = link?.getAttribute('href')?.replace(/^#/, '');
      if (!id || !jumpTo(id)) return;
      e.preventDefault();
      history.replaceState(null, '', `#${id}`);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
      document.removeEventListener('submit', onSubmit);
      window.removeEventListener('pageshow', onShow);
      phone.removeEventListener('change', onWidth);
    };
  }, []);
  return null;
}
