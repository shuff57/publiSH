import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// On a 390 px phone the forward row is a column; with wrapping on, the go-live form (flex-basis 100%) was put in a
// second column beside Start the free trial, outside the card, and the page scrolled sideways to 687 px.
describe('the board on a phone', () => {
  const css = readFileSync('components/owner/OwnerAdmin.module.css', 'utf8');
  const phone = css.slice(css.indexOf("/* Make it live's box fills the width; its button too. */"));
  const block = phone.slice(0, phone.indexOf('}\n}') + 3);

  it('keeps the stage buttons and the go-live box in one column that never wraps', () => {
    expect(block).toMatch(/\.forward \{ flex-wrap: nowrap; \}/);
    // ...inside the phone media query, not on desktop.
    const before = css.slice(0, css.indexOf("/* Make it live's box fills the width; its button too. */"));
    expect(before.lastIndexOf('@media (max-width: 640px)')).toBeGreaterThan(before.lastIndexOf('}\n\n'));
  });
});
