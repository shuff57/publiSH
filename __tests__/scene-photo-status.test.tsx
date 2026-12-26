// @vitest-environment happy-dom
// The editor's Preview says when a scene picture is still coming, and offers to try again when it did not arrive.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import ScenePhotoStatus from '@/components/builder/ScenePhotoStatus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doc = { version: 1 as const, sections: [] };

it('shows loading, then the failure with Try again, then nothing', async () => {
  document.body.innerHTML = '<section data-section="scene"><div id="frame"><img></div></section><div id="root"></div>';
  const image = document.querySelector('img')!;
  image.setAttribute('src', '/templates/scenes/a.webp');
  Object.defineProperty(image, 'complete', { configurable: true, get: () => false });
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<ScenePhotoStatus doc={doc} />));
  const frame = document.getElementById('frame')!;
  expect(frame.textContent).toBe('Loading photo…');

  await act(async () => { image.dispatchEvent(new Event('error')); });
  expect(frame.textContent).toContain('Photo didn’t load.');

  await act(async () => frame.querySelector('button')!.click());
  expect(frame.textContent).toBe('Loading photo…');
  expect(image.getAttribute('src')).toBe('/templates/scenes/a.webp');

  await act(async () => { image.dispatchEvent(new Event('load')); });
  expect(frame.textContent).toBe('');
  await act(async () => root.unmount());
});
