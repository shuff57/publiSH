// A link drawn as a filled button must say its own words' color under the pointer: app/globals.css gives every link
// `a:hover { color: var(--link-hover) }`, which is the button's own color, so its words would be gone.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('filled buttons under the pointer', () => {
  it('keep their words readable', () => {
    const missing: string[] = [];
    for (const file of ['app', 'components'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((f) => `${dir}/${f}`)).filter((f) => f.endsWith('.module.css'))) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, name, body] of css.matchAll(/(?:^|\})\s*\.(primary|main|send|startGuide|try|barDone)\s*\{([^}]*)\}/g)) {
        if (!/background:\s*var\(--accent\)/.test(body)) continue;
        const hover = [...css.matchAll(new RegExp(`\\.${name}:hover[^{]*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
        if (!/(?:^|[;\s])color:/.test(hover)) missing.push(`${file} .${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
