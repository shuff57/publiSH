// Shared plumbing for the e2e setup: the staging D1 through wrangler, and the files the setup
// hands to the specs (e2e/.auth, gitignored and deleted by the teardown).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const AUTH_DIR = path.join(__dirname, '.auth');
export const ADMIN_STATE = path.join(AUTH_DIR, 'admin.json');
const FIXTURE_FILE = path.join(AUTH_DIR, 'fixture.json');
export const E2E_ADMIN = 'e2e-admin@3d4u.test';

export interface Fixture {
  pieceId: number;
  slug: string;
  name: string;
  price: number;
  total: number;
}

export function saveFixture(f: Fixture) {
  mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(FIXTURE_FILE, JSON.stringify(f), { mode: 0o600 });
}

export function fixture(): Fixture {
  return JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
}

/** Runs SQL on the staging D1 and returns the rows. Never production: the db name and env are fixed. */
export function stagingSql<T = Record<string, unknown>>(sql: string): T[] {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', '3d4u-staging', '--env', 'staging', '--remote', '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' } }
  );
  return (JSON.parse(out.slice(out.indexOf('[')))[0]?.results ?? []) as T[];
}
