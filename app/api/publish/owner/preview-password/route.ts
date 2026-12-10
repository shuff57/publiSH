import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { ownerSiteRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { handoffSecret } from '@/lib/auth/handoff';
import { checkResponse, H, PREVIEW_PASSWORD_PATH, signRequest, sitePasswordKey } from '@/lib/preview-password';
import { previewEmail } from '@/lib/preview';
import { sealPassword, showsPreviewLogin, storePreviewLogin } from '@/lib/preview-login';
import { readLedger, blankSite } from '@/lib/trials';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

// The board's "New password" (publiSH's own /admin): form POST { site }. Needs the owner session. Asks the
// client site for a new password for its preview login (lib/preview-password.ts), checks the answer is the
// site's own, and keeps it sealed on the board (lib/preview-login.ts) to show and resend. The password is
// never logged and never put in an address.
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });
// A result for one site's card: it names the site and that the button was "Make a password", so the card
// says what happened (components/owner/OwnerAdmin.tsx finishLine) and an error shows on that card.
const forSite = (key: string, code: string) => {
  const k = encodeURIComponent(key);
  return code === 'saved' ? `?saved=${k}&did=password#site-${k}` : `?error=${code}&site=${k}&did=password#site-${k}`;
};

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = String(form?.get('site') ?? '');
  const row = ownerSiteRows().find((r) => r.key === key && !r.staging);
  const env = process.env as Record<string, string | undefined>;
  const secret = handoffSecret();
  const publicKey = env.PREVIEW_LOGIN_PUBLIC_KEY;
  if (!row || !stageFromBoard(key)) return back(origin, forSite(key, 'password_failed'));
  if (!secret || !publicKey) return back(origin, forSite(key, 'password_off'));
  const db = getD1();
  const ledger = (await readLedger(db)).get(key) ?? blankSite(key);
  if (!showsPreviewLogin(ledger.status)) return back(origin, forSite(key, 'password_not_preview'));
  // The site resets only its own preview login. If the board names another editor login for this client,
  // a password for the preview login would be shown next to the wrong email.
  const login = previewEmail(key);
  if (ledger.editorEmail && ledger.editorEmail.toLowerCase() !== login) return back(origin, forSite(key, 'password_other_login'));
  try {
    // This site's own key, never the shared secret itself (lib/preview-password.ts).
    const siteSecret = await sitePasswordKey(secret, key);
    const headers = await signRequest(siteSecret, key);
    const res = await fetch(`${row.url.replace(/\/$/, '')}${PREVIEW_PASSWORD_PATH}`, { method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const body = await res.text();
    if (!res.ok || !(await checkResponse(siteSecret, headers[H.nonce], body, res.headers.get(H.sig) ?? ''))) {
      console.error('[preview-password] the site refused or did not sign its answer', key, res.status);
      return back(origin, forSite(key, res.status === 429 ? 'password_limited' : 'password_failed'));
    }
    const { email, password } = JSON.parse(body) as { email?: unknown; password?: unknown };
    if (email !== login || typeof password !== 'string' || password.length < 10) return back(origin, forSite(key, 'password_failed'));
    await storePreviewLogin(db, key, await sealPassword(publicKey, password));
  } catch (err) {
    console.error('[preview-password] failed', key, (err as { name?: string })?.name ?? 'error');
    return back(origin, forSite(key, 'password_failed'));
  }
  return back(origin, forSite(key, 'saved'));
}
