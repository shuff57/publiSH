import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Owner, 2026-12-09: both sign-ins stay with no end date. The login screens must not hint at one.
describe('login screens', () => {
  for (const file of ['app/login/LoginClient.tsx', 'components/showcase/PublishLogin.tsx']) {
    it(`${file} says nothing about the password sign-in ending`, () => {
      const src = readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(src).not.toMatch(/for a little longer|for now|until further notice|will end|stop working/i);
    });
  }
});
