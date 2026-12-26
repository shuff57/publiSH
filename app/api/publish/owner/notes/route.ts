import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { boardRows } from '@/lib/publish-owner-sites';
import { markSiteNote } from '@/lib/notes-client';
import { handoffSecret } from '@/lib/auth/handoff';
import { readLedger } from '@/lib/trials';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { resolveSiteKey } from '@/lib/sites';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Notes tab's "Mark done" and "Reopen" (publiSH's /admin/notes): form POST { site, id, action }. Needs the
// owner session. Asks the preview, signed with its own notes key (lib/notes-client.ts), to change the note;
// the preview refuses unless it is a preview by its own record.
const back = (origin: string, key: string, query: string) =>
  new Response(null, { status: 303, headers: { location: `${origin}/admin/notes?site=${encodeURIComponent(key)}&${query}#notes-${encodeURIComponent(key)}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return new Response(null, { status: 303, headers: { location: `${origin}/admin?error=signed_out` } });
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  const action = String(form?.get('action') ?? '');
  const id = Number(form?.get('id') ?? '');
  const db = getD1();
  const [rows, ledger] = await Promise.all([boardRows(db).catch(() => []), readLedger(db).catch(() => new Map())]);
  const row = rows.find((r) => r.key === key && !r.staging);
  if (!form || !row || key === '4u3d' || ledger.get(key)?.status !== 'preview' || (action !== 'done' && action !== 'reopen') || !Number.isSafeInteger(id) || id < 1) {
    return new Response(null, { status: 303, headers: { location: `${origin}/admin/notes?error=failed` } });
  }
  const base = siteContactScope(publishLoginEnv()).base(key, row.url);
  if (!base) return back(origin, key, 'error=skipped');
  const res = await markSiteNote(base, key, handoffSecret(), id, action === 'done');
  if (!res.ok) return back(origin, key, `error=${res.why}`);
  return back(origin, key, `did=${action}`);
}
