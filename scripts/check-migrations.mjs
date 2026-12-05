// Deploy guard: refuses to deploy while the remote D1 has unapplied migrations. Code that INSERTs a new
// column (for example 0038 rights_confirmed_at on POST /api/group) returns 500 on every request if it ships
// before its migration. Runs in the "predeploy" npm lifecycle script, before the backup.
// Manual run: node scripts/check-migrations.mjs
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DB_NAME = '3d4u';

/** File names listed by `wrangler d1 migrations list`; it prints "No migrations to apply!" when none are pending. */
export function pendingMigrations(output) {
  if (/no migrations to apply/i.test(output)) return [];
  return [...new Set(output.match(/\b\d{4}_[A-Za-z0-9_-]+\.sql\b/g) ?? [])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  let out;
  try {
    out = execFileSync(npx, ['wrangler', 'd1', 'migrations', 'list', DB_NAME, '--remote'], { encoding: 'utf8' });
  } catch (err) {
    console.error('[check-migrations] could not read the remote migration list; not deploying.', err.message);
    process.exit(1);
  }
  const pending = pendingMigrations(out);
  if (pending.length > 0) {
    console.error(`[check-migrations] unapplied remote migrations: ${pending.join(', ')}`);
    console.error('Apply them first (README "Database migrations"), then deploy. Deploying now would break inserts that use the new columns.');
    process.exit(1);
  }
  console.log('[check-migrations] remote D1 is up to date.');
}
