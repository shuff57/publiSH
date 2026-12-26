// Shared plumbing for the e2e setup: the staging D1 through wrangler, and the files the setup
// hands to the specs (e2e/.auth, gitignored and deleted by the teardown).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const AUTH_DIR = path.join(__dirname, '.auth');
export const ADMIN_STATE = path.join(AUTH_DIR, 'admin.json');
const FIXTURE_FILE = path.join(AUTH_DIR, 'fixture.json');
export const E2E_ADMIN = 'e2e-admin@4u3d.test';
/** 4U3D's staging D1 keeps its Cloudflare name after the key became 4u3d (stage 2 of the rename changes it). */
const STAGING_D1 = '3d4u-staging';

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

/** What a spec answers for the page editor's save when it keeps the write to itself: without a revision the editor treats the save as failed. */
export const SAVED = { success: true, data: { revision: 'e2e', versions: [] } };

/**
 * A run on this machine instead of staging (README, "Without staging"): the folder `wrangler dev --persist-to` keeps its
 * database in. It goes with a localhost address and only with one, so the site and the SQL are never two different places.
 */
const LOCAL_STATE = process.env.E2E_LOCAL_STATE;
const localSite = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(process.env.E2E_BASE_URL ?? '');
if (!!LOCAL_STATE !== localSite) throw new Error('E2E_LOCAL_STATE and a localhost E2E_BASE_URL go together: set both, or neither.');

/**
 * Which stage of the made-up client site in client-site.json this run is for ("live": open to visitors; "preview": still
 * being made), or neither: 4U3D (README, "A client's site"). Only ever on this machine.
 */
export const CLIENT_SITE = process.env.E2E_CLIENT_SITE;
if (CLIENT_SITE && (!LOCAL_STATE || !['live', 'preview'].includes(CLIENT_SITE))) throw new Error('E2E_CLIENT_SITE is live or preview, and goes with E2E_LOCAL_STATE.');

/** Runs SQL on the staging D1 (or its local copy) and returns the rows. Never production: the db name and env are fixed. */
export function stagingSql<T = Record<string, unknown>>(sql: string): T[] {
  const where = LOCAL_STATE ? ['--local', '--persist-to', LOCAL_STATE] : ['--remote'];
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', STAGING_D1, '--env', 'staging', ...where, '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' } }
  );
  return (JSON.parse(out.slice(out.indexOf('[')))[0]?.results ?? []) as T[];
}
