import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('footer mobile layout', () => {
  it('stacks the link columns so inline-flex links do not run together at 390px', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../components/Footer.module.css'), 'utf8');
    const mobile = css.slice(css.indexOf('@media (max-width: 767px)'));
    expect(mobile).toMatch(/\.grid > nav\s*\{[^}]*flex-direction:\s*column/);
  });
});
