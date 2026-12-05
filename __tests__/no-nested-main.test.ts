import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// app/layout.tsx wraps every page in <main id="main-content">. axe flags a second <main>
// (landmark-no-duplicate-main, landmark-main-is-top-level).
describe('landmarks', () => {
  it('the layout owns the only <main>; no page or component adds another', () => {
    const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
    expect(read('app/layout.tsx')).toMatch(/<main\b/);
    const files = ['app', 'components']
      .flatMap((d) => readdirSync(path.join(process.cwd(), d), { recursive: true }).map((f) => d + '/' + String(f)))
      .filter((f) => /\.tsx$/.test(f) && f !== 'app/layout.tsx');
    expect(files.filter((f) => /<main\b/.test(read(f)))).toEqual([]);
  });
});
