'use client';

// The way back for an owner who pressed "See it on my site" (lib/owner-look.ts). Only in the tab they came from.
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ArrowLeft, X } from '@phosphor-icons/react';
import { endLook, hasAsked, readLook, type OwnerLook as Look } from '@/lib/owner-look';
import styles from './OwnerLook.module.css';

export default function OwnerLook({ closed = false }: { /** The site is not open to visitors yet. */ closed?: boolean }) {
  const path = usePathname();
  const [look, setLook] = useState<Look | null>(null);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    // Back in the admin: the look is over.
    if (path.startsWith('/admin')) endLook();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- this tab's storage is only there in the browser
    setLook(readLook());
  }, [path]);
  // Signed out in this tab, or the page drawn inside the editor: no bar.
  const { data: session } = useSession();
  const on = !!look && session?.user?.role === 'admin' && !path.startsWith('/admin') && !path.startsWith('/builder');
  useEffect(() => {
    if (!on) return;
    const page = document.documentElement;
    page.setAttribute('data-owner-look', '');
    // Its words take one line or three, so the page keeps the room it really needs below its own last line (globals.css).
    const measure = () => { if (bar.current) page.style.setProperty('--owner-look', `${bar.current.offsetHeight}px`); };
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (bar.current) watch?.observe(bar.current);
    return () => {
      watch?.disconnect();
      page.removeAttribute('data-owner-look');
      page.style.removeProperty('--owner-look');
    };
  }, [on]);
  if (!look || !on) return null;
  return (
    <aside ref={bar} className={styles.bar} aria-label="For you, the owner">
      <a href={look.href} className={styles.back}><ArrowLeft size={20} weight="bold" aria-hidden="true" /> Back to {look.to}</a>
      <span className={styles.note}>{!closed ? 'Only you see this bar.' : hasAsked() ? 'Not open to visitors yet. You asked us to open it.' : 'Your site is still closed to visitors.'}</span>
      <button type="button" className={styles.close} aria-label="Close this bar" onClick={() => { endLook(); setLook(null); }}><X size={20} aria-hidden="true" /></button>
    </aside>
  );
}
