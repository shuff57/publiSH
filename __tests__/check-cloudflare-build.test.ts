import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = resolve('scripts/check-cloudflare-build.mjs');
let cwd: string;
let server: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'publish-cloudflare-build-'));
  server = join(cwd, '.open-next/server-functions/default');
  mkdirSync(server, { recursive: true });
  writeFileSync(join(cwd, '.open-next/worker.js'), 'export default {};');
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const check = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });

it('accepts the patched handler', () => {
  writeFileSync(join(server, 'handler.mjs'), 'class Server{getMiddlewareManifest(){return null}}');
  expect(check().status).toBe(0);
});

it('rejects the unpatched handler that breaks sign-in on Workers', () => {
  writeFileSync(join(server, 'handler.mjs'), 'class Server{getMiddlewareManifest(){return this.minimalMode?null:require(this.middlewareManifestPath)}}');
  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('middleware manifest patch is missing');
});

it('rejects a build with a Worker entry but no server handler', () => {
  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('build is incomplete');
});

it('rejects a handler too big for a Worker to hold up under load', () => {
  writeFileSync(join(server, 'handler.mjs'), 'x'.repeat(45_000_001));
  const result = check();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('45 MB');
});
