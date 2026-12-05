import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { securityHeaders } from '@/lib/security-headers';

// Static assets (served by the Workers ASSETS binding, bypassing Next's headers()) get their
// headers from public/_headers. It must stay identical to the production header set.
describe('public/_headers', () => {
  it('mirrors the production security headers', () => {
    const file = readFileSync('public/_headers', 'utf8');
    for (const h of securityHeaders(false)) expect(file).toContain(`  ${h.key}: ${h.value}`);
    expect(file.startsWith('/*\n')).toBe(true);
  });
});
