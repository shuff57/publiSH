// Archive the fixture piece (old test orders keep it), delete the throwaway admin, drop e2e/.auth.
import { existsSync, rmSync } from 'node:fs';
import { AUTH_DIR, E2E_ADMIN, fixture, stagingSql } from './staging';

export default async function globalTeardown() {
  try {
    if (existsSync(AUTH_DIR)) {
      const { pieceId } = fixture();
      stagingSql(`UPDATE products SET archived_at = CURRENT_TIMESTAMP, visible = 0 WHERE id = ${Number(pieceId)}`);
    }
  } catch (err) {
    console.error('[e2e teardown] could not archive the fixture piece', err);
  }
  stagingSql(`DELETE FROM admin_users WHERE email = '${E2E_ADMIN}'`);
  rmSync(AUTH_DIR, { recursive: true, force: true });
}
