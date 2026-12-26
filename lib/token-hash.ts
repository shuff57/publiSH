// How every emailed link's token is stored: its SHA-256 hash, never the token. Its own module with no imports, so the
// Worker entry's scheduled jobs can use it too; lib/privacy-confirmation.ts re-exports it.
export async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
