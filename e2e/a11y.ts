// axe-core, WCAG 2.2 A and AA, shared by the specs. Returns one line per violation.
import type { Page } from '@playwright/test';

const AXE = require.resolve('axe-core/axe.min.js');

export async function axeViolations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    // @ts-expect-error injected global
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] });
    // A box scrolled halfway under a bar that stays on the screen measures as a small target. Each one is measured again in
    // the middle of the screen, where nothing covers it: still too small there is a real fault.
    const at = scrollY;
    for (const v of r.violations) if (v.id === 'target-size') {
      const small = [];
      for (const n of v.nodes) {
        const el = document.querySelector(n.target[0]);
        if (!el) { small.push(n); continue; }
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        // @ts-expect-error injected global
        const again = await window.axe.run(el, { runOnly: { type: 'rule', values: ['target-size'] } });
        // Only a clear yes lets it go: covered or undecided is not one.
        const sure = again.passes.some((p: { nodes: { any: { data?: { messageKey?: string } }[] }[] }) =>
          p.nodes.some((m) => m.any.length && m.any.every((c) => c.data?.messageKey !== 'obscured')));
        if (again.violations.length || !sure) small.push(n);
      }
      v.nodes = small;
    }
    scrollTo({ top: at, behavior: 'instant' });
    return r.violations.filter((v: { nodes: unknown[] }) => v.nodes.length).map((v: { id: string; impact: string; nodes: { target: string[] }[] }) =>
      `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  });
}
