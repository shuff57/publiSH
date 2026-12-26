import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = resolve('scripts/lean-route-manifests.mjs');
const full = {
  moduleLoading: { prefix: '/_next/' },
  ssrModuleMapping: { 1: { '*': { id: '2' } } },
  clientModules: { '/build/components/Header.tsx': { id: 1, chunks: ['a = b;'] } },
  entryCSSFiles: { '/build/app/layout': [{ path: 'a.css' }] },
  rscModuleMapping: {},
};
const file = (route: string) => `globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["${route}"]=${JSON.stringify(full)};`;
const read = (path: string) => {
  const text = readFileSync(join(cwd, path), 'utf8');
  const scope: { __RSC_MANIFEST?: Record<string, unknown> } = {};
  new Function('globalThis', text)(scope);
  return scope.__RSC_MANIFEST!;
};
const put = (path: string, text: string) => {
  mkdirSync(join(cwd, path, '..'), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
let cwd: string;
const run = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'publish-lean-manifests-'));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('empties an API route’s manifest, in the build and its standalone copy, and leaves pages alone', () => {
  const api = 'server/app/api/contact/route_client-reference-manifest.js';
  const page = '.next/server/app/about/page_client-reference-manifest.js';
  put(`.next/${api}`, file('/api/contact/route'));
  put(`.next/standalone/.next/${api}`, file('/api/contact/route'));
  put(page, file('/about/page'));
  expect(run().status).toBe(0);
  const lean = { moduleLoading: full.moduleLoading, ssrModuleMapping: {}, clientModules: {}, entryCSSFiles: {}, rscModuleMapping: {} };
  expect(read(`.next/${api}`)).toEqual({ '/api/contact/route': lean });
  expect(read(`.next/standalone/.next/${api}`)).toEqual({ '/api/contact/route': lean });
  expect(read(page)).toEqual({ '/about/page': full });
});

it('stops the build when Next writes a shape it does not know, so the Worker cannot grow back unnoticed', () => {
  put('.next/server/app/x/route_client-reference-manifest.js', 'export default {};');
  const result = run();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('no __RSC_MANIFEST entry');
});
