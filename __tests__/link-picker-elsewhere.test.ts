// The other places that take an address, and why they keep a plain box rather than the "Goes to" picker
// (components/builder/LinkField.tsx): each is something other than a link on this site the owner chooses.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(p, 'utf8');

describe('boxes that stay boxes, each with a plain line saying what goes in it', () => {
  it('a new page’s own address is made from its name and explained', () => {
    const s = src('components/admin-ui/NewPageForm.tsx');
    expect(s).toContain('<label htmlFor="np-slug" className={ui.label}>Address</label>');
    expect(s).toContain('Made from the name; you can change it.');
    expect(s).not.toContain('LinkField');
  });

  it('a moved address keeps a path box for the old one, and its target is already a page list by name', () => {
    const s = src('components/admin-ui/RedirectsCard.tsx');
    expect(s).toContain('Type the part after the site name, like /about-us, or paste a whole link to the old page.');
    expect(s).toContain('<Picker label="Send visitors to" value={to} onChange={setTo}');
    expect(s).toContain('options={targets.map(t => ({ value: t.href, label: t.label }))}');
    expect(s).not.toContain('LinkField');
  });

  it('a market card’s links go to the maker’s own shop (https), so each says so', () => {
    const s = src('components/showcase/CardEditor.tsx');
    expect(s).toContain('It must start with https://. “Visit the shop” goes here.');
    expect(s).toContain('aria-describedby={`p-url-${p.id}-hint`}');
    expect(s).toContain('<p id={`p-url-${p.id}-hint`} className={styles.hint}>The page for just this piece in your shop, starting with https://. Leave it empty and the piece links to your shop.</p>');
    expect(s).not.toContain('LinkField');
  });

  it('the sample editor passes its pages to the same editor, so its links already use the picker', () => {
    expect(src('components/showcase/SandboxEditor.tsx')).toMatch(/linkSuggestions=\{\[\{ href: '\/', label: 'Home' \}/);
    expect(src('components/builder/Fields.tsx')).toContain('<LinkField value={v.href} pages={env.linkSuggestions}');
  });
});
