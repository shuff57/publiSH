// The admin pieces list on a phone: Add product stays above the list (never floating over the list) and the
// reorder arrows are full touch targets. Source-level: the page needs a seeded catalog and jsdom cannot start.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const page = read('app/(admin)/admin/pieces/page.tsx');
const start = read('components/admin-ui/NewProductDraft.tsx');
const css = read('app/(admin)/admin/pieces/pieces.module.css');
const ui = read('app/(admin)/admin/admin-ui.module.css');

describe('admin pieces list on a phone', () => {
  it('has no floating Add a product; the one above the list shows at every width, and bringing things over from Etsy waits at the end', () => {
    expect(page).not.toContain('ui.fab');
    expect(page).not.toContain('headActions');
    expect(start.match(/\/> Add a product/g)).toHaveLength(1);
    expect(page.indexOf('/admin/pieces/import')).toBeGreaterThan(page.indexOf('</Choices>'));
    expect(start).toMatch(/shopActions[^>]*>\s*<Link href=\{href\} aria-label="Add a product"/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{[^@]*\.head \{ flex-wrap: wrap;[^@]*\.actions \{ flex-basis: 100%; \}/);
  });

  it('keeps one filled button: Add a product, with nothing yet too, and every other action is an outline', () => {
    expect(start).toContain("className={`${ui.primary} ${addClassName}`}");
    expect(start.match(/ui\.primary/g)).toHaveLength(1);
    expect(page).not.toContain('ui.primary');
    expect(page).toMatch(/<Link href="\/admin\/menus\/new" className=\{ui\.secondary\}>\s*Create a \{group\.noun\}\s*<\/Link>/);
  });

  it('makes the reorder arrows 44px with a gap on phones, without changing other icon buttons', () => {
    expect(ui).toMatch(/@media \(max-width: 767px\) \{\s*\.rowOrder \{ gap: 8px; \}\s*\.rowOrder \.iconBtn \{ width: 44px; height: 44px; \}/);
  });

  it('the piece form\'s More options fold turns a chevron instead of a +/− sign', () => {
    const form = read('components/admin-ui/PieceForm.module.css');
    expect(form).not.toContain("content: '+'");
    expect(form).toMatch(/\.more\[open\] > \.moreSummary::before \{ transform: rotate\(45deg\); \}/);
    expect(form).toMatch(/prefers-reduced-motion: reduce\) \{ \.moreSummary::before \{ transition: none; \} \}/);
  });
});
