import { readFileSync } from 'node:fs';

// OpenNext patches Next's server so it does not load the middleware manifest with a dynamic require.
// The patch was skipped when a release was built with node_modules linked to another checkout.
const worker = '.open-next/worker.js';
const server = '.open-next/server-functions/default/handler.mjs';
const MAX_HANDLER_BYTES = 45_000_000;

try {
  const entry = readFileSync(worker, 'utf8');
  const handler = readFileSync(server, 'utf8');
  if (!entry.trim() || !handler.trim()) throw new Error('The OpenNext build is incomplete. Run npm run build:cf.');
  if (/\brequire\s*\(\s*this\.middlewareManifestPath\s*\)/.test(handler)) {
    throw new Error('The Next.js middleware manifest patch is missing. Run npm ci in this checkout, then npm run build:cf.');
  }
  // A 53 MB handler deployed fine and then answered half of concurrent requests with error 1102; 45.5 MB did not.
  if (Buffer.byteLength(handler) > MAX_HANDLER_BYTES) {
    throw new Error(`The server handler is ${(Buffer.byteLength(handler) / 1e6).toFixed(1)} MB, over the ${MAX_HANDLER_BYTES / 1e6} MB a Worker holds up under. See scripts/lean-route-manifests.mjs.`);
  }
} catch (error) {
  const message = error.code === 'ENOENT' ? 'The OpenNext build is incomplete. Run npm run build:cf.' : error.message;
  console.error(`[check-cloudflare-build] ${message}`);
  process.exitCode = 1;
}
