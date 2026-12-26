import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { readDomains } from '@/lib/custom-domains';
import { checkMail, saveMailDomain, setMoveOk, type MailError } from '@/lib/site-mail';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Mailbox block in the "Own domain" fold on publiSH's own /admin (showcase Worker only): form POST { site, action,
// domain }. Needs the owner session. save: the mail domain (the website domain or a parent of it), then a DNS lookup;
// move / hold: the owner's "Move their mail here" tick, on or off; check: look DNS up again now (lib/site-mail.ts).
// Records only ever come from the setup-call script (app/api/publish/mail-records), never from here.
const ACTIONS = ['save', 'move', 'hold', 'check'] as const;
type Action = (typeof ACTIONS)[number];
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });
const at = (key: string, action: Action) => `&site=${encodeURIComponent(key)}&did=mail_${action}#site-${encodeURIComponent(key)}`;

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  const action = String(form?.get('action') ?? '') as Action;
  const db = getD1();
  const row = form && ACTIONS.includes(action) ? (await boardRows(db).catch(() => [])).find((r) => r.key === key && !r.staging) : undefined;
  if (!row || !(row.provisioned || stageFromBoard(key))) return back(origin, '?error=mail_failed');
  if (siteContactScope(publishLoginEnv()).active) return back(origin, `?error=mail_scoped${at(key, action)}`);
  let err: MailError | null;
  try {
    if (action === 'save') {
      const website = (await readDomains(db)).get(key)?.hostname ?? null;
      err = await saveMailDomain(db, key, String(form?.get('domain') ?? ''), website);
      if (!err) err = await checkMail(db, key);
    } else if (action === 'move' || action === 'hold') err = await setMoveOk(db, key, action === 'move');
    else err = await checkMail(db, key, fetch, new Date(), 4000);
  } catch (e) {
    console.error('[mail] failed', action, (e as { name?: string })?.name ?? 'error');
    err = 'mail_failed';
  }
  return back(origin, err ? `?error=${err}${at(key, action)}` : `?saved=${encodeURIComponent(key)}${at(key, action)}`);
}
