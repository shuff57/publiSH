// Exports the production D1 database to a timestamped SQL file.
// Runs automatically before every deploy via the "predeploy" npm lifecycle
// script, so each deploy is preceded by a fresh, restorable snapshot.
//
// Manual run:   npm run db:backup
// Restore:      npx wrangler d1 execute 3d4u --remote --file=backups/<file>.sql
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// 4U3D's production D1 keeps its Cloudflare name after the site key became 4u3d (stage 2 renames it).
const DB_NAME = '3d4u';
const BACKUP_DIR = 'backups';

// ISO timestamp, filesystem-safe (no colons — Windows rejects them in names).
const stamp = new Date().toISOString().replace(/:/g, '-').replace(/\..+$/, '');
const outFile = join(BACKUP_DIR, `${DB_NAME}-${stamp}.sql`);

mkdirSync(BACKUP_DIR, { recursive: true });

console.log(`[db:backup] exporting remote D1 "${DB_NAME}" -> ${outFile}`);

// No shell: pass args as an array so nothing is interpolated into a command
// string. On Windows the npx shim is npx.cmd.
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

try {
  execFileSync(
    npx,
    ['wrangler', 'd1', 'export', DB_NAME, '--remote', `--output=${outFile}`],
    { stdio: 'inherit' }
  );
  console.log(`[db:backup] done: ${outFile}`);
} catch {
  console.error('[db:backup] FAILED — aborting deploy so you are never left without a backup.');
  console.error('[db:backup] To deploy anyway, run the build+deploy commands directly:');
  console.error('[db:backup]   npm run build:cf && npx opennextjs-cloudflare deploy');
  process.exit(1);
}
