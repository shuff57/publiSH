import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// Cloudflare Workers throws on redirect: 'error' before the request leaves. Node accepts it, so mocked and Node tests
// pass while the deployed Worker fails (the shop Domain page, 12-22). Use 'manual' and check the status.
// Reads the files itself, not through git: the public copy of this code is not a git repository when it is checked.
const files = (at: string): string[] => {
  const s = statSync(at, { throwIfNoEntry: false });
  if (!s) return [];
  return s.isDirectory() ? readdirSync(at).flatMap((name) => files(path.join(at, name))) : [at];
};

it('never asks the Workers runtime for redirect: error', () => {
  const sources = ['app', 'lib', 'workers', 'custom-worker.js'].flatMap(files).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
  expect(sources.length).toBeGreaterThan(100);
  expect(sources.filter((f) => /redirect: *['"]error['"],/.test(readFileSync(f, 'utf8')))).toEqual([]);
});
