// Where a section's words, photos and buttons are drawn in the editor's preview, for turning it into a free canvas.
import type { Measured } from '@/lib/builder/canvas-from';

const LAPTOP_BANNER = 620;

/** null when the preview is not showing the computer arrangement, or the section is not there. */
export function measureSection(sid: string): Measured | null {
  if (!window.matchMedia('(min-width: 961px)').matches) return null;
  const section = document.querySelector<HTMLElement>(`[data-canvas-section][data-sid="${CSS.escape(sid)}"] [data-section]`)
    ?? document.querySelector<HTMLElement>(`[data-section][data-sid="${CSS.escape(sid)}"]`);
  if (!section) return null;
  const column = section.querySelector<HTMLElement>('.site-container') ?? section;
  const box = column.getBoundingClientRect();
  const css = getComputedStyle(column);
  const left = box.left + (parseFloat(css.paddingLeft) || 0);
  const width = box.width - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
  // A banner as tall as the window is measured at a laptop's height: the editor's preview window is taller.
  const tall = column.firstElementChild as HTMLElement | null;
  const was = tall?.getAttribute('style') ?? null;
  if (tall && parseFloat(getComputedStyle(tall).minHeight) > LAPTOP_BANNER) {
    // A transition would still report the old height.
    tall.style.transition = 'none';
    tall.style.minHeight = `${LAPTOP_BANNER}px`;
  }
  const top = section.getBoundingClientRect().top;
  const marks: Measured['marks'] = [];
  for (const el of section.querySelectorAll<HTMLElement>('[data-part], img')) {
    const img = el.tagName === 'IMG';
    const part = img ? 'img' : el.dataset.part!;
    const link = !img && part.endsWith('.label');
    // A button is as big as the button, not its words.
    const drawn = link ? (el.closest<HTMLElement>('a, .btn, button') ?? el) : el;
    const r = drawn.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    // Paragraphs are sized themselves, not their wrapper.
    const style = getComputedStyle((!img && el.querySelector('p')) || el);
    const centred = !img && (link ? drawn.parentElement && getComputedStyle(drawn.parentElement).justifyContent === 'center' || style.textAlign === 'center' : style.textAlign === 'center');
    marks.push({
      part, x: r.left - left, y: r.top - top, w: r.width, h: r.height,
      font: parseFloat(style.fontSize) || 0,
      ...(el.dataset.cardIndex ? { item: Number(el.dataset.cardIndex) } : {}),
      ...(centred ? { center: true } : {}),
      ...(link ? { look: drawn.classList.contains('btn-outline') ? 'outline' as const : drawn.classList.contains('btn') ? 'solid' as const : 'link' as const } : {}),
    });
  }
  if (was !== null) tall!.setAttribute('style', was);
  else tall?.removeAttribute('style');
  return { width, marks };
}
