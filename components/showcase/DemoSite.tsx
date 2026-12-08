'use client';

// A template shown as a whole sample site on publiSH (app/demo/[key]/page.tsx): publiSH's bar on top
// (unless it sits inside publiSH's own viewer), a sample header and footer in the template's look,
// and links that stay put, because the sample business has no other pages.
/* eslint-disable @next/next/no-html-link-for-pages -- these leave the app for publiSH's own pages
   (target _top), or are the sample site's links, which never navigate. */
import { useEffect, useRef, useState } from 'react';
import { SampleFormContext } from '@/components/ContactEmbed';
import styles from './DemoSite.module.css';
import Wordmark from './Wordmark';

const NAV: Record<string, string[]> = {
  shops: ['Shop', 'About', 'Visit'],
  food: ['Menu', 'About', 'Find us'],
  services: ['Services', 'Work', 'Book'],
  events: ['Programme', 'Tickets', 'About'],
  simple: ['About', 'Contact'],
};

interface Props {
  name: string;
  label: string;
  templateKey: string;
  category: string;
  /** Inside publiSH's viewer, which has its own bar. */
  framed: boolean;
  children: React.ReactNode;
}

export default function DemoSite({ name, label, templateKey, category, framed, children }: Props) {
  const site = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState(false);

  useEffect(() => {
    const el = site.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !el.contains(a)) return;
      e.preventDefault();
      // Links to a part of this page still go there.
      const hash = (a.getAttribute('href') ?? '').split('#')[1];
      const target = hash ? document.getElementById(hash) : null;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      setNote(true);
      clearTimeout(timer);
      timer = setTimeout(() => setNote(false), 3200);
    };
    el.addEventListener('click', onClick);
    return () => {
      el.removeEventListener('click', onClick);
      clearTimeout(timer);
    };
  }, []);

  return (
    <>
      {!framed && (
        <div className={styles.bar}>
          <a href="/templates" target="_top" className={styles.brand} aria-label="publiSH, all templates">
            <Wordmark className={styles.mark} />
          </a>
          <p className={styles.what}>
            Sample site <span aria-hidden="true">·</span> {label} template
          </p>
          <div className={styles.actions}>
            <a href="/templates" target="_top" className={styles.ghost}>All templates</a>
            <a href={`/demo/${encodeURIComponent(templateKey)}/edit`} target="_top" className={styles.ghost}>Try the editor</a>
            <a href={`/start?template=${encodeURIComponent(templateKey)}`} target="_top" className={styles.cta}>Start with this one</a>
          </div>
        </div>
      )}
      <div ref={site} data-demo-site="">
        <header className={styles.header}>
          <a href="/" className={styles.name}>{name}</a>
          <nav aria-label="Sample site">
            <ul className={styles.nav}>
              {(NAV[category] ?? NAV.simple).map((n) => (
                <li key={n}><a href={`/${n.toLowerCase().replace(/\s+/g, '-')}`}>{n}</a></li>
              ))}
            </ul>
          </nav>
        </header>
        <SampleFormContext.Provider value={true}>{children}</SampleFormContext.Provider>
        <footer className={styles.footer}>
          <p className={styles.footName}>{name}</p>
          <p>A sample site made from a publiSH template. The business, words and prices are made up.</p>
        </footer>
      </div>
      <p className={styles.note} role="status" data-show={note}>
        {note ? 'This sample has one page. On your own site, every link goes where you choose.' : ''}
      </p>
    </>
  );
}
