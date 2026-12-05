import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.resolve(__dirname, '../app/checkout/CheckoutClient.tsx'), 'utf8');

describe('checkout page before the cart hydrates', () => {
  it('renders a shell with the h1 instead of null (empty cart redirects to /cart)', () => {
    const block = src.slice(src.indexOf('if (!hydrated) {'));
    const shell = block.slice(0, block.indexOf('\n  }\n'));
    expect(shell).not.toMatch(/return null/);
    expect(shell).toContain('<h1');
    expect(shell).toContain('role="status"');
  });
});
