import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { escapeHtml } from '@/lib/email/templates/_layout';
import { sendEmail } from '@/lib/email/transport';
import { siteHandoffSecret, usableMaster } from '@/lib/handoff-secret';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';
import { ownerEnv } from '@/lib/publish-owner';
import { boardRows } from '@/lib/publish-owner-sites';
import { sellingCredential, SELLING_BODY_LIMIT, verifySellingRequest } from '@/lib/selling-auth';
import { SELLING_TERMS_VERSION, sellingTerms } from '@/lib/selling-terms';
import { site } from '@/lib/site';
import { siteStatement } from '@/lib/site-key-db';
import { resolveSiteKey, SITES, type SiteConfig, type SiteKey } from '@/lib/sites';
import { SUPPORT } from '@/lib/support';

// POST /api/publish/selling: a hosted site says its owner switched selling on or off. publiSH records who agreed to
// what, moves the site to that plan on the board, and emails Left Hand Dev. The site changes only if this says yes.
// The monthly price is the same on both plans, so no subscription changes; the share is taken on each card sale.

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

function inputFrom(text: string): { on: boolean; by: string; version: string } | null {
  try {
    const { on, by, version } = JSON.parse(text);
    if (typeof on !== 'boolean' || typeof by !== 'string' || by.length > 254 || !/^[^\s@<>]+@[^\s@<>]+$/.test(by) || typeof version !== 'string') return null;
    return { on, by, version };
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const login = publishLoginEnv();
  if (!site().showcase || ownerEnv().SHOP_ENV === 'staging' || siteContactScope(login).active || new URL(req.url).search) return reply({}, 404);
  const credential = sellingCredential(req);
  const master = login.PUBLISH_HANDOFF_SECRET;
  if (!credential || !usableMaster(master)) return reply({}, 401);
  const body = await readCapped(req, SELLING_BODY_LIMIT);
  if (!body.ok) return reply({}, 413);
  const key = resolveSiteKey(credential.site);
  if (!(await verifySellingRequest(await siteHandoffSecret(master, key), credential, body.text))) return reply({}, 401);
  const input = inputFrom(body.text);
  if (!input) return reply({}, 400);
  if (input.on && input.version !== SELLING_TERMS_VERSION) return reply({ error: 'The price wording changed. Reload the page and read it again.' }, 409);
  const db = getD1();
  const row = (await boardRows(db)).find((r) => r.key === key && !r.staging);
  // Only a site set up with nothing for sale switches: a built-in one says so here, a provisioned one says so itself.
  const configured = (SITES as Partial<Record<SiteKey, SiteConfig>>)[key as SiteKey];
  if (!row || (configured ? !configured.noShop : !row.provisioned)) return reply({ error: 'Ask Left Hand Dev to switch selling for this site.' }, 403);
  const plan = input.on ? 'shop' : 'site';
  const terms = input.on ? sellingTerms().join('\n') : 'Selling switched off.';
  const now = new Date().toISOString();
  const claimed = await db
    .prepare('INSERT OR IGNORE INTO plan_acceptances (site_key, plan, accepted_by, terms, terms_version, nonce, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(key, plan, input.by, terms, SELLING_TERMS_VERSION, credential.nonce, now)
    .run();
  if (!claimed.meta.changes) return reply({ error: 'That request was already used.' }, 409);
  await siteStatement(db, 'INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?site)', key).run();
  await siteStatement(db, 'UPDATE hosted_sites SET plan = ?, updated_at = ? WHERE site_key = ?site', plan, now, key).run();
  const name = row.name || configured?.name || key;
  const said = input.on ? `switched selling ON and accepted the Shop plan.\n\n${terms}\n\nSet up card payments for this site before it can take cards.` : 'switched selling OFF. The plan is Site again.';
  const text = `${name} (${key}): ${input.by} ${said}`;
  await sendEmail({ kind: 'plan_change', to: SUPPORT, subject: `${name}: selling switched ${input.on ? 'on' : 'off'}`, text, html: `<pre style="white-space:pre-wrap">${escapeHtml(text)}</pre>` }).catch(() => {});
  return reply({ ok: true, plan });
}
