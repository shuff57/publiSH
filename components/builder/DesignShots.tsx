'use client';

// True small pictures of sections, in this site's own colours and fonts. One hidden copy of the editor's preview page
// draws them with the site's own section components (the messages it already takes: mode, css, doc), and each picture
// is that markup, still, in a small frame of its own where no script runs. Loaded only once a picture is asked for.
import { memo, useEffect, useRef, useState } from 'react';
import type { Section } from '@/lib/builder/types';
import type { ToCanvas } from './Canvas';
import css from './DesignShots.module.css';

/** The computer screen every picture is drawn for, so sizes that follow the screen (a tall banner) stay true. */
export const SHOT_WIDTH = 1280;
const SHOT_HEIGHT = 800;
/** The shortest a picture's box is, in the page's own pixels: a thin section still has something to look at. */
const SHOT_MIN = 220;
/** A first section with the main heading, so each design is drawn as one added under it. */
const ABOVE: Section = { id: 'shot-above', type: 'text', content: { title: 'Heading', body: '', link: { label: '', href: '' } }, layout: {} };

export interface Shot {
  html: string;
  height: number;
}

/** Undoes "hidden until scrolled into view" (components/ScrollReveal.tsx): a still picture is never scrolled. */
function reveal(root: Element) {
  for (const el of root.querySelectorAll<HTMLElement>('[style*="opacity"]')) {
    if (el.style.opacity === '0' && el.style.transition.includes('opacity')) {
      el.style.opacity = '';
      el.style.transform = '';
    }
  }
}

/** One section of the preview page as a page of its own: the same styles and the same elements around it. */
export function shotOf(page: Document, id: string): Shot | null {
  const section = page.querySelector<HTMLElement>(`[data-sid="${id}"]`);
  if (!section) return null;
  const natural = Math.ceil(section.getBoundingClientRect().height);
  const height = Math.min(SHOT_HEIGHT, Math.max(SHOT_MIN, natural));
  const shrink = natural > SHOT_HEIGHT ? `body{justify-content:flex-start!important}body>*{transform:scale(${SHOT_HEIGHT / natural});transform-origin:top center}` : '';
  let node: HTMLElement = section.cloneNode(true) as HTMLElement;
  node.querySelectorAll('script, noscript, iframe, video').forEach((el) => el.remove());
  reveal(node);
  for (let up = section.parentElement; up && up !== page.body; up = up.parentElement) {
    const around = up.cloneNode(false) as HTMLElement;
    around.appendChild(node);
    node = around;
  }
  const root = page.documentElement.cloneNode(false) as HTMLElement;
  const head = page.createElement('head');
  page.querySelectorAll('style, link[rel="stylesheet"]').forEach((el) => head.appendChild(el.cloneNode(true)));
  const still = page.createElement('style');
  still.textContent = `*,*::before,*::after{animation:none!important;transition:none!important}html{overflow:hidden}body{margin:0;min-height:${height}px;display:flex;flex-direction:column;justify-content:center}body>*{width:100%}${shrink}`;
  head.appendChild(still);
  const body = page.body.cloneNode(false) as HTMLElement;
  body.appendChild(node);
  root.appendChild(head);
  root.appendChild(body);
  return { html: `<!doctype html>${root.outerHTML}`, height };
}

/**
 * Pictures of `wanted` sections, by id, as they become ready. `frame` is the hidden preview they are drawn in: put it
 * anywhere on the page. A picture that cannot be made is just missing.
 */
export function useShots(canvasUrl: string, wanted: Section[], lookCss: () => string) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [shots, setShots] = useState<Record<string, Shot>>({});
  const [ready, setReady] = useState(false);
  const [needed, setNeeded] = useState(false);
  if (wanted.length && !needed) setNeeded(true);
  const look = useRef(lookCss);
  useEffect(() => {
    look.current = lookCss;
  });
  const send = (m: ToCanvas) => ref.current?.contentWindow?.postMessage(m, window.location.origin);

  useEffect(() => {
    if (!needed) return;
    function heard(e: MessageEvent<{ type?: string }>) {
      if (e.origin === window.location.origin && e.source === ref.current?.contentWindow && e.data?.type === 'ready') setReady(true);
    }
    window.addEventListener('message', heard);
    send({ type: 'hello' });
    return () => window.removeEventListener('message', heard);
  }, [needed]);

  const missing = wanted.filter((s) => !shots[s.id]);
  const key = missing.map((s) => s.id).join();
  useEffect(() => {
    if (!ready || !key) return;
    send({ type: 'mode', mode: 'preview' });
    send({ type: 'css', css: look.current() });
    send({ type: 'doc', doc: { version: 1, sections: [ABOVE, ...missing] } });
    let timer = 0;
    let tries = 0;
    let stopped = false;
    async function take() {
      const page = ref.current?.contentDocument;
      const there = page ? missing.filter((s) => page.querySelector(`[data-sid="${s.id}"]`)) : [];
      // A message form's fields come from a script, after the section itself.
      const drawn = there.filter((s) => {
        const form = page!.querySelector(`[data-sid="${s.id}"] [data-lhd-contact]`);
        return !form || form.childElementCount > 0;
      });
      // Some kinds draw nothing until they have something to show: stop waiting for those, and for a form after longer.
      if ((there.length < missing.length && ++tries < 20) || (drawn.length < there.length && ++tries < 60)) {
        timer = window.setTimeout(take, 100);
        return;
      }
      await page?.fonts?.ready;
      if (stopped || !page) return;
      const made = drawn.map((s) => [s.id, shotOf(page, s.id)] as const).filter((x): x is readonly [string, Shot] => !!x[1]);
      if (made.length) setShots((had) => ({ ...had, ...Object.fromEntries(made) }));
    }
    timer = window.setTimeout(take, 100);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per set of pictures still to take (`key`)
  }, [ready, key]);

  const frame = needed ? (
    <iframe ref={ref} src={canvasUrl} className={css.source} title="" aria-hidden="true" tabIndex={-1} onLoad={() => send({ type: 'hello' })} data-shot-source="" />
  ) : null;
  return { shots, frame };
}

/** A picture of a section, still and silent: the button around it has the name. */
export const ShotPicture = memo(function ShotPicture({ shot }: { shot: Shot }) {
  const box = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setScale(el.clientWidth / SHOT_WIDTH));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <span ref={box} className={css.picture} style={{ aspectRatio: `${SHOT_WIDTH} / ${shot.height}` }} aria-hidden="true">
      <iframe srcDoc={shot.html} sandbox="allow-same-origin" loading="lazy" title="" tabIndex={-1}
        style={{ width: SHOT_WIDTH, height: SHOT_HEIGHT, transform: `scale(${scale})` }} />
    </span>
  );
});
