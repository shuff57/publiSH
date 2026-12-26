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

  // Without it the hashed files went out with max-age=0, must-revalidate. Chrome re-registers a page's @font-face
  // rules after a same-site frame with fonts of its own (Check site's hidden layout frames), and the admin text then
  // showed in the fallback face for the whole revalidation round trip.
  it('caches the hashed build files for a year, immutable', () => {
    const file = readFileSync('public/_headers', 'utf8');
    expect(file).toMatch(/^\/_next\/static\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
  });
});
