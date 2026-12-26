// @vitest-environment happy-dom
// On a touch screen the links in a scene picture are chosen below it, three at a time, then moved or resized.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { EditContext, type EditApi } from '@/components/builder/EditContext';
import SceneEdit from '@/components/site-sections/SceneEdit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const spots = ['One', 'Two', 'Three', 'Four'].map((label, index) => ({ index, label, area: { x: 10, y: 10, w: 20, h: 20, px: 50, py: 50 } }));

const screen = (touch: boolean) => vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: touch, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);

it('keeps no box chosen with a mouse, so the photo under them can still be pressed', async () => {
  screen(false);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(<SceneEdit sid="s1" spots={spots} stage={(layer) => <div>{layer}</div>} />));
  await act(async () => host.querySelector<HTMLElement>('[aria-label^="Spot 1,"]')!.focus());
  expect(host.querySelector('[data-active], [data-picked]')).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it('pages the links in threes, and resizes the chosen one a press at a time', async () => {
  screen(true);
  const onEdit = vi.fn();
  const onResizeMode = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(
    <EditContext.Provider value={{ onEdit, onResizeMode } as unknown as EditApi}>
      <SceneEdit sid="s1" spots={spots} stage={(layer) => <div>{layer}</div>} />
    </EditContext.Provider>,
  ));
  const names = () => [...host.querySelectorAll('ol button')].map((b) => b.textContent);
  const press = (words: string) => act(async () => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === words);
    if (!button) throw new Error(`no button: ${words}`);
    button.click();
  });

  expect(names()).toEqual(['1One', '2Two', '3Three']);
  await press('More links');
  expect(names()).toEqual(['4Four']);
  await press('4Four');
  expect(host.querySelector('[data-active]')?.getAttribute('aria-label')).toContain('Spot 4, Four');
  expect(onResizeMode).not.toHaveBeenCalled();

  await press('Resize area');
  expect(onResizeMode).toHaveBeenLastCalledWith(true);
  await press('+ Larger');
  // Its own step in Undo.
  expect(onEdit).toHaveBeenLastCalledWith('s1', 'spots.3.area', expect.stringContaining('23 23'), true);
  await press('Done resizing');
  expect(onResizeMode).toHaveBeenLastCalledWith(false);
  await press('Change picture link');
  expect(host.querySelector('[data-active]')).toBeNull();
  await act(async () => root.unmount());
});
