// @vitest-environment happy-dom
// Moving words more than once. The preview's own component runs here over a stand-in layout: a column, and one
// heading whose box follows its override the way the stylesheet would place it.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Arrange, { holdable, type ArrangeCommand, type ArrangeMessage } from '@/components/builder/Arrange';
import { blockProps, boxOf, setBox, setGrow, type AdjustChange, type Device } from '@/lib/builder/adjust';
import type { PageDoc } from '@/lib/builder/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** How wide the words "Hello" are drawn. */
const HELLO = 106;
const SIZES = { desktop: { view: 1280, pad: 32 }, phone: { view: 390, pad: 16 } } as const;

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** `news` and `unselected`: for the tests of pressing on a block, which watch what the editor is told and when. */
function preview(align: 'left' | 'center', device: Device = 'desktop', { news, unselected }: { news?: ReturnType<typeof holdable<ArrangeMessage>>; unselected?: boolean } = {}) {
  const { view, pad } = SIZES[device];
  const column = view - pad * 2;
  let drawn = HELLO;
  const p = device === 'desktop' ? 'd' : 'p';
  (window as unknown as { happyDOM: { setViewport: (v: { width: number }) => void } }).happyDOM.setViewport({ width: view });
  document.body.innerHTML = `<div data-canvas-section data-sid="s"><section data-section="cta"><div class="site-container" style="padding-left:${pad}px;padding-right:${pad}px"><h2 data-block="title" style="text-align:${align}">Hello</h2></div></section></div><div id="app"></div>`;
  const title = document.querySelector('h2')!;

  const boxRect = (el: Element) => {
    if (el !== title) return rect(0, el.matches('.site-container') ? 40 : 0, view, el.matches('.site-container') ? 400 : 600);
    const tokens = (title.getAttribute('data-adj') ?? '').split(' ');
    const value = (token: string, name: string) => (tokens.includes(token) ? Number(title.style.getPropertyValue(`--adj-${p}${name}`)) : null);
    const width = ((value(`${p}w`, 'w') ?? 100) / 100) * column;
    return rect(pad + ((value(p, 'x') ?? 0) / 100) * column, 100 + (value(p, 'y') ?? 0), width, 50);
  };
  const wordsRect = () => {
    const box = boxRect(title);
    // Words never draw wider than their block: they wrap.
    const width = Math.min(drawn, box.width);
    return rect(box.left + (align === 'center' ? (box.width - width) / 2 : 0), box.top, width, 50);
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxRect(this);
  });
  vi.spyOn(document, 'createRange').mockImplementation(
    () => ({ selectNodeContents: () => {}, getClientRects: () => [wordsRect()] }) as unknown as Range
  );

  const docRef = { current: { version: 1, sections: [{ id: 's', type: 'cta', content: { title: 'Hello' }, layout: {} }] } as unknown as PageDoc };
  const commit = (change: AdjustChange) => {
    let sec = docRef.current.sections[0];
    for (const [path, box] of Object.entries(change.boxes)) sec = setBox(sec, path, change.device, box);
    sec = setGrow(sec, change.device, change.grow);
    docRef.current = { ...docRef.current, sections: [sec] };
    const props = blockProps(sec, 'title', true);
    if (props['data-adj']) title.setAttribute('data-adj', props['data-adj']);
    else title.removeAttribute('data-adj');
    for (const [name, v] of Object.entries(props.style ?? {})) title.style.setProperty(name, String(v));
  };
  const commandRef = createRef<((c: ArrangeCommand) => void) | null>() as React.RefObject<((c: ArrangeCommand) => void) | null>;
  root = createRoot(document.getElementById('app')!);
  let shown = NaN;
  const post = (m: ArrangeMessage) => {
    if (m.type === 'block' && m.block) shown = m.block.x;
  };
  act(() => root!.render(<Arrange doc={docRef.current} docRef={docRef} commit={commit} post={news?.post ?? post} hold={news?.hold ?? (() => {})} commandRef={commandRef} />));
  const send = (c: ArrangeCommand) => act(() => commandRef.current!(c));
  if (!unselected) send({ op: 'select', sid: 's', path: 'title' });

  return {
    column,
    /** The number the panel's X shows. */
    x: () => shown,
    /** Where the first letter is drawn. */
    words: () => wordsRect().left,
    top: () => wordsRect().top,
    /** The client types more, and the words now take this share of their block. */
    reword: (share: number) => {
      drawn = boxRect(title).width * share;
    },
    nudgeDown: () => send({ op: 'set', values: { y: boxRect(title).top + 1 } }),
    setX: (x: number) => send({ op: 'set', values: { x } }),
    setW: (w: number) => send({ op: 'set', values: { w } }),
    box: () => boxOf(docRef.current.sections[0], 'title', device),
  };
}

describe.each([
  ['centred', 'center', 'desktop'],
  ['left-aligned', 'left', 'desktop'],
  ['centred, phone', 'center', 'phone'],
] as const)('moving %s words again and again', (_name, align, device) => {
  it('lands where asked each time, and back at the start takes the full width again', () => {
    const view = preview(align, device);
    const start = view.x();
    const words = view.words();
    for (const by of [40, 80, 30]) {
      view.setX(start + by);
      expect(Math.abs(view.x() - (start + by))).toBeLessThanOrEqual(1);
      expect(Math.abs(view.words() - (words + by))).toBeLessThanOrEqual(1.5);
    }
    expect(view.box()?.fit).toBe(true);
    view.setX(start);
    expect(Math.abs(view.words() - words)).toBeLessThanOrEqual(1.5);
  });

  it('keeps stepping under repeated nudges', () => {
    const view = preview(align, device);
    const words = view.words();
    for (let n = 1; n <= 8; n++) view.setX(view.x() + 10);
    expect(Math.abs(view.words() - (words + 80))).toBeLessThanOrEqual(2);
  });
});

describe.each(['left', 'center'] as const)('%s words that grew after being moved', (align) => {
  it('do not jump when nudged, though they now fill the narrowed block', () => {
    const view = preview(align);
    view.setX(view.x() + 500);
    view.reword(0.98);
    const [words, top] = [view.words(), view.top()];
    view.nudgeDown();
    expect(view.top()).toBe(top + 1);
    expect(Math.abs(view.words() - words)).toBeLessThanOrEqual(1);
    view.setX(view.x() - 1);
    view.setX(view.x() + 1);
    expect(Math.abs(view.words() - words)).toBeLessThanOrEqual(3);
  });
});

describe('a width the client chose', () => {
  it('stays as it is when the words move', () => {
    const view = preview('center');
    view.setW(400);
    const chosen = view.box()?.w;
    expect(chosen).toBeCloseTo((400 / view.column) * 100, 2);
    view.setX(view.x() + 60);
    view.setX(view.x() + 60);
    expect(view.box()?.w).toBe(chosen);
    expect(view.box()?.fit).toBeUndefined();
  });

  it('takes over from a width the move had taken', () => {
    const view = preview('center');
    view.setX(view.x() + 60);
    view.setW(400);
    expect(view.box()?.fit).toBeUndefined();
    expect(view.box()?.w).toBeCloseTo((400 / view.column) * 100, 2);
  });
});

// The editor's panel opens on what the preview tells it, and takes width from the preview. Told while the pointer is
// still down, the page shrinks under it and a dragged block lands somewhere else.
describe('pressing a block that is not selected yet', () => {
  const pointer = (type: string, clientY: number) =>
    new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 40, clientY, altKey: true });

  function press() {
    const told: unknown[] = [];
    const news = holdable<ArrangeMessage>((m) => {
      if (m.type === 'block' && m.block) told.push(m.block.path);
    });
    const view = preview('left', 'desktop', { news, unselected: true });
    act(() => {
      document.querySelector('h2')!.dispatchEvent(pointer('pointerdown', 110));
    });
    return { view, told, news };
  }

  it('tells the editor only once it is let go, and moves as far as it was dragged', () => {
    const { view, told } = press();
    act(() => {
      window.dispatchEvent(pointer('pointermove', 150));
    });
    expect(told).toEqual([]);
    act(() => {
      window.dispatchEvent(pointer('pointerup', 210));
    });
    expect(told).toContain('title');
    expect(view.box()?.y).toBe(100);
  });

  it.each(['pointercancel', 'blur'])('tells the editor when the press ends by %s', (end) => {
    const { view, told } = press();
    expect(told).toEqual([]);
    act(() => {
      window.dispatchEvent(end === 'blur' ? new Event('blur') : pointer(end, 110));
    });
    expect(told).toContain('title');
    expect(view.box()).toBeUndefined();
  });

  it('holds back the section being selected too, and nothing else', () => {
    const sent: string[] = [];
    const news = holdable<{ type: string }>((m) => sent.push(m.type));
    news.hold(true);
    for (const type of ['select', 'adjust', 'block']) news.post({ type });
    expect(sent).toEqual(['adjust']);
    news.hold(false);
    expect(sent).toEqual(['adjust', 'select', 'block']);
  });
});
