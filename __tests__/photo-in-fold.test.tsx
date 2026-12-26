// @vitest-environment happy-dom
// A photo of a gallery has its field inside a closed fold. A dialog opened in there has no size and freezes the page, so
// the folds around it open first; and what the editor says once a photo has changed.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesignerBar, EditorToast } from '@/components/builder/DesignerBar';
import { FIELD_ATTR, OPEN_EVENT, URL_ATTR, changedPhoto, focusAltBox, requestPhotoOpen } from '@/components/admin-ui/photo-request';

const URL = '/api/images/products/jar/1.jpg';
afterEach(() => { document.body.innerHTML = ''; });

function gallery() {
  document.body.innerHTML = `<details id="outer"><summary>More</summary><details id="inner"><summary>Photo 2</summary><fieldset>
    <div ${FIELD_ATTR}="" ${URL_ATTR}="${URL}"></div><label for="alt">Photo description</label><input id="alt"></fieldset></details></details>`;
  const field = document.querySelector<HTMLElement>(`[${FIELD_ATTR}]`)!;
  field.getClientRects = () => [{}] as unknown as DOMRectList;
  field.scrollIntoView = () => {};
  return field;
}
const folds = () => [...document.querySelectorAll('details')].map((d) => d.open);

describe('a photo inside a closed fold', () => {
  it('opens every fold around it before its picker', () => {
    const field = gallery();
    let seen: boolean[] = [];
    field.addEventListener(OPEN_EVENT, () => { seen = folds(); });
    expect(folds()).toEqual([false, false]);
    requestPhotoOpen({ id: 's1', url: URL, nth: 0 });
    expect(seen).toEqual([true, true]);
  });
  it('and before the cursor goes to its description', () => {
    expect(focusAltBox(gallery())).toBe(true);
    expect(folds()).toEqual([true, true]);
    expect(document.activeElement?.id).toBe('alt');
  });
});

describe('which photo changed', () => {
  const list = (...images: string[]) => images.map((image) => ({ image, alt: '', caption: 'Summer jars' }));
  it('finds the one swapped in place, in a list or alone', () => {
    expect(changedPhoto(list('/a.jpg', '/b.jpg'), list('/a.jpg', '/c.jpg'))).toBe('/c.jpg');
    expect(changedPhoto('/a.jpg', '/c.webp')).toBe('/c.webp');
  });
  it('says nothing when one was added, taken away or moved, or only words changed', () => {
    expect(changedPhoto(list('/a.jpg'), list('/a.jpg', '/c.jpg'))).toBeNull();
    expect(changedPhoto(list('/a.jpg', '/b.jpg'), list('/a.jpg'))).toBeNull();
    expect(changedPhoto(list('/a.jpg', '/b.jpg'), list('/b.jpg', '/a.jpg'))).toBeNull();
    expect(changedPhoto([{ image: '/a.jpg', caption: 'One' }], [{ image: '/a.jpg', caption: 'Two' }])).toBeNull();
  });
});

it('the message about a new photo offers to describe it', () => {
  const html = renderToStaticMarkup(<EditorToast text="Photo changed." next={{ label: 'Describe it', run: vi.fn() }} undo={vi.fn()} close={vi.fn()} />);
  expect(html).toMatch(/Photo changed\..*Describe it<\/button>.*Undo<\/button>/);
});

it('Exit and Preview keep their names when a small screen shows only their pictures', () => {
  const none = () => {};
  const html = renderToStaticMarkup(<DesignerBar backLabel="Exit" onBack={none} pageName="Home" pagesOpen={false} status="Saved" saving={false} phone={false} setPhone={none} previewing={false}
    setPreviewing={none} publishLabel="Publish" canPublish publishing={false} publish={none} more={[]} />);
  expect(html).toMatch(/<button[^>]*aria-label="Exit"/);
  expect(html).toMatch(/<button[^>]*aria-label="Preview"/);
});
