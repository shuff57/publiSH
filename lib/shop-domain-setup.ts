import { addDomain, cfCall, cfConfig, checkDomain, CLOUDFLARE_GONE, FALLBACK_ORIGIN, markInUse, revalidateDomain, readDomain, readDomains, removeDomain, RECHECK_MS, type CfConfig, type CfHostname, type DnsRecord, type DomainError, type SiteDomain } from './custom-domains';
import { usableMaster } from './handoff-secret';
import { releaseDomain } from './domain-release';
import { cleanEmail } from './owner-input';
import { siteStatement } from './site-key-db';
import { SITES } from './sites';
import { cloudflareCanAdd, inspectShopDns, isBareDomain, needsSubdomain, ownershipRecord } from './shop-domain-dns';
import { shopDomainConnect, shopDomainConnectConfigured } from './shop-domain-connect';
import { withDomainLock } from './shop-domain-lock';
import { publicShopRouteWorks } from './shop-domain-probe';
import { domainApexMessage, type CloudflareCleanup, type CloudflareConflict, type DomainDns, type DomainReply, type DomainView } from './shop-domain-types';
import { claimDomainOAuth, domainOAuthConfig, purgeExpiredDomainOAuth, startDomainOAuth, withDomainOAuthToken } from './shop-domain-cloudflare-oauth';
import { cloudflareDns, cloudflareMailAtApex, cloudflareTxtExists, cloudflareWebsiteRecords, cloudflareWildcardConflicts } from './shop-domain-cloudflare-dns';
import { readLedger, stageFor, type Db } from './trials';

type Setup = { hostname: string; proof: string; bare_hostname: string | null; dns_json: string | null; notify_on_connect: number; cloudflare_dns_json?: string | null; cloudflare_added_at?: number | null };
type DomainChange = { action: 'status' | 'check' | 'remove' } | { action: 'start'; hostname: string; bare?: string; typedBare?: boolean } |
  { action: 'cloudflare_start'; browserBinding: string; returnOrigin: string } |
  { action: 'cloudflare_finish'; browserBinding: string; state: string } |
  { action: 'cloudflare_dismiss'; cleanupId: string };
export type DomainInput = DomainChange | { action: 'connect-options' } | { action: 'connect' };
type Email = { send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string }): Promise<unknown> };
type Options = {
  db: Db;
  env: Record<string, unknown>;
  master: string;
  site: string;
  fetcher?: typeof fetch;
  release: (remove: () => Promise<DomainError | null>) => Promise<string | null>;
};
type Work = Omit<Options, 'fetcher'> & { cf: CfConfig; fetcher: typeof fetch };
class DomainProblem extends Error {}
const INTERRUPTED = 'Cloudflare may have created the hostname during an interrupted request. Ask publiSH to check the Cloudflare audit log before retrying.';

// A resolver that looked up the new name before it existed can answer "no such record" for 30 minutes. Some slack on top,
// then the guided steps and the button come back.
const CLOUDFLARE_ADDED_MS = 45 * 60_000;

async function readSetup(db: Db, key: string) {
  return siteStatement(db, 'SELECT * FROM shop_domain_setup WHERE site = ?site', key).first<Setup>();
}

function cloudflareCleanup(proof: string, recordsJson?: string | null): CloudflareCleanup {
  const id = proof.slice('publish-domain='.length);
  return { id, comment: `Added by publiSH (${id})`, records: recordsJson ? JSON.parse(recordsJson) as DnsRecord[] : [] };
}

function emailBinding(env: Record<string, unknown>): Email | undefined {
  const email = env.EMAIL as Email | undefined;
  return typeof email?.send === 'function' ? email : undefined;
}

async function observeDns({ db, site, fetcher }: Work, setup: Setup, domain: SiteDomain | null) {
  const records = domain?.cfId ? domain.records : [ownershipRecord(setup.hostname, setup.proof),
    { type: 'CNAME' as const, name: setup.hostname, value: FALLBACK_ORIGIN }];
  const dns = await inspectShopDns(fetcher, setup.hostname, records);
  await siteStatement(db, 'UPDATE shop_domain_setup SET dns_json = ? WHERE site = ?site', JSON.stringify(dns), site).run();
  return dns;
}

async function view({ db, env, site }: Options): Promise<DomainView> {
  const [setup, domain, removed] = await Promise.all([readSetup(db, site), readDomain(db, site),
    siteStatement(db, 'SELECT proof, records_json FROM shop_domain_cloudflare_cleanup WHERE site = ?site ORDER BY rowid LIMIT 1', site)
      .first<{ proof: string; records_json: string }>(),
  ]);
  const enabled = !!cfConfig(env);
  const cleanup = removed ? cloudflareCleanup(removed.proof, removed.records_json) : undefined;
  if (!setup && !domain) return { enabled, cloudflareCleanup: cleanup };
  const phase = domain?.withdrawnAt ? 'removing' : setup && !domain?.cfId ? 'proof'
    : domain?.status !== 'verified' || domain.shopRouteReady === false ? 'securing'
    : domain.inUseAt ? 'connected' : 'ready';
  const problem = phase === 'proof' && setup && await hasAttempt(db, site, setup.hostname) ? INTERRUPTED : domain?.problem;
  const dns = setup?.dns_json ? JSON.parse(setup.dns_json) as DomainDns : undefined;
  const added = (phase === 'proof' || phase === 'securing') && domain?.problem !== CLOUDFLARE_GONE && Date.now() - (setup?.cloudflare_added_at ?? 0) < CLOUDFLARE_ADDED_MS;
  const hostname = domain?.hostname ?? setup!.hostname;
  const cloudflare = !added && enabled && !!domainOAuthConfig(env) && (phase === 'proof' || phase === 'securing') &&
    !!dns && cloudflareCanAdd(hostname, dns) && domain?.problem !== CLOUDFLARE_GONE;
  return {
    enabled,
    cloudflareCleanup: cleanup,
    domain: {
      hostname,
      apex: isBareDomain(hostname) || undefined,
      phase,
      records: domain?.records ?? [],
      bare: setup?.bare_hostname ?? undefined,
      dns,
      cloudflareAdded: added || undefined,
      cloudflare,
      cloudflareCleanup: setup?.cloudflare_dns_json ? cloudflareCleanup(setup.proof, setup.cloudflare_dns_json) : undefined,
      emailOnConnect: Boolean(setup?.notify_on_connect && emailBinding(env)),
      proof: phase === 'proof' ? setup?.proof : undefined,
      problem,
      // Never beside the Cloudflare sign-in: that one looks for conflicting records and mail before adding anything.
      domainConnectAvailable: enabled && phase === 'proof' && !problem && !added && !cloudflare && shopDomainConnectConfigured(env),
    },
  };
}

async function hasAttempt(db: Db, site: string, host: string) {
  return Boolean(await siteStatement(db, 'SELECT 1 FROM shop_domain_create_attempts WHERE site = ?site AND hostname = ?', site, host).first());
}

async function createHostname(work: Work, setup: Setup, reservation: SiteDomain | null) {
  const { db, cf, site, fetcher } = work;
  const { hostname } = setup;
  const interrupted = await hasAttempt(db, site, hostname);
  if (interrupted) {
    const list = await cfCall<CfHostname[]>(cf, 'GET', '', null, fetcher, 8000, new URLSearchParams({ hostname }));
    if (!list.ok || !Array.isArray(list.result) || list.result.some((record) => record.hostname === hostname)) {
      throw new DomainProblem(INTERRUPTED);
    }
  }
  await siteStatement(db, 'INSERT OR IGNORE INTO shop_domain_create_attempts (site, hostname, attempted_at) VALUES (?site, ?, ?)',
    site, hostname, new Date().toISOString()).run();
  if (reservation) await siteStatement(db, "DELETE FROM site_domains WHERE site = ?site AND cf_id = ''", site).run();
  const error = await addDomain(db, cf, site, hostname, fetcher, new Date(), true);
  if (!error || (!interrupted && error !== 'domain_failed')) {
    await siteStatement(db, 'DELETE FROM shop_domain_create_attempts WHERE site = ?site AND hostname = ?', site, hostname).run();
  }
  if (error) throw new DomainProblem(error === 'domain_failed' ? INTERRUPTED : domainErrorText(error));
}

/** A hostname publiSH added from its board that is still waiting, with no setup for its shop's Domain page to work from. */
async function boardDomainToAdopt(db: Db, site: string) {
  const [setup, domain] = await Promise.all([readSetup(db, site), readDomain(db, site)]);
  return !setup && domain?.cfId && domain.status === 'pending' && domain.problem !== CLOUDFLARE_GONE &&
    !domain.inUseAt && !domain.withdrawnAt ? domain : null;
}

/**
 * Gives that domain a setup, so its shop gets the Cloudflare button. The hostname only ever comes from this site's own
 * row, which stays as it is. Only where the button can work: elsewhere the page already shows the records to add.
 */
async function adoptBoardDomain({ db, cf, site, fetcher }: Work) {
  const found = await boardDomainToAdopt(db, site);
  if (!found) return;
  const dns = await inspectShopDns(fetcher, found.hostname, found.records);
  // The row may be old: Cloudflare has to still hold the hostname before records are offered for it.
  if (!cloudflareCanAdd(found.hostname, dns) || await checkDomain(db, cf, site, fetcher)) return;
  const domain = await boardDomainToAdopt(db, site);
  if (!domain) return;
  await siteStatement(db, `INSERT OR IGNORE INTO shop_domain_setup (site, hostname, proof, dns_json, checked_at)
    VALUES (?site, ?, ?, ?, ?)`, site, domain.hostname, `publish-domain=${crypto.randomUUID()}`, JSON.stringify(dns), Date.now()).run();
}

const CLOUDFLARE_FALLBACK = 'Cloudflare couldn’t finish adding your records. Try again or follow the steps below.';

const wwwInstead = (host: string) => ` Or remove this domain here and enter www.${host} instead, which leaves this address as it is.`;
const NOT_READY = 'publiSH couldn’t get Cloudflare ready for this address, so it hasn’t added anything. Try again in a moment.';
const GONE = 'Cloudflare no longer has this domain. Remove it here and add it again, then press Connect with Cloudflare.';
const mailAtAddress = (host: string) => `Email or file transfer for this domain uses this address (see the records listed). Pointing ${host} at your shop would stop it, so publiSH hasn’t added anything. Ask your email provider to move it to its own name first, such as mail.${host} with its own A record, and point the MX record there.${wwwInstead(host)}`;
// With no MX among them these are only other names for the address, and mail may well be fine where it is.
const aliasAtAddress = (host: string) => `Other names for this domain point at this address (see the records listed), so they would stop working if ${host} pointed at your shop. publiSH hasn’t added anything. If nothing uses them, delete them in Cloudflare DNS and press Connect with Cloudflare again. If something does, ask that provider to give them their own A record first.${wwwInstead(host)}`;
const HELD_BY = {
  worker: 'This address looks like it’s used by a Cloudflare Worker. In Cloudflare, open Workers & Pages → the project → Settings → Domains & Routes and remove this domain, then press Connect with Cloudflare again. Whatever the Worker shows at this address will stop. If no project lists the address, check the record under DNS → Records.',
  pages: 'This address looks like it’s used by a Cloudflare Pages project. In Cloudflare, delete its CNAME record under DNS → Records, then open Workers & Pages → the project → Custom domains and remove this domain. Then press Connect with Cloudflare again. The Pages site will stop showing at this address.',
};

async function connectCloudflare(work: Work, input: Extract<DomainChange, { action: 'cloudflare_start' | 'cloudflare_finish' }>,
  setup: Setup | null, domain: SiteDomain | null): Promise<DomainReply> {
  const { db, cf: saas, site, env, fetcher } = work;
  const config = domainOAuthConfig(env);
  if (!config || !setup || domain?.withdrawnAt || (domain && domain.hostname !== setup.hostname)) {
    return { error: 'Cloudflare setup is unavailable for this address. Follow the steps below.' };
  }
  const { hostname, proof } = setup;
  if (input.action === 'cloudflare_start') {
    const dns = setup.dns_json ? JSON.parse(setup.dns_json) as DomainDns : null;
    if (domain?.problem === CLOUDFLARE_GONE) return { error: GONE };
    if (!dns || !cloudflareCanAdd(hostname, dns)) return { error: CLOUDFLARE_FALLBACK };
    return { cloudflareAuthorization: await startDomainOAuth(db, { ...input, site, hostname, proof }) };
  }
  const attempt = await claimDomainOAuth(db, { ...input, site, hostname, proof });
  if (!attempt) return { error: 'This Cloudflare sign-in expired or was already used. Check the status below. If it hasn’t moved on, connect again or follow the steps.' };
  if (!attempt.code) return { error: 'Cloudflare access was canceled. Try again or follow the steps below.' };
  try {
    // Only a run that finishes says the records are added: one that stops part way leaves the button and the steps.
    await siteStatement(db, 'UPDATE shop_domain_setup SET cloudflare_added_at = NULL WHERE site = ?site AND proof = ?', site, proof).run();
    return await withDomainOAuthToken(config, attempt, fetcher, async (token, signal) => {
      const timedFetch: typeof fetch = (url, init) => fetcher(url, {
        ...init, redirect: 'manual', signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      });
      const dns = await observeDns({ ...work, fetcher: timedFetch }, setup, domain);
      if (!dns.zone || !cloudflareCanAdd(hostname, dns)) return { error: CLOUDFLARE_FALLBACK };
      const apex = dns.zone === hostname;
      // Nothing is written for a hostname publiSH's Cloudflare no longer holds, or whose checks have stopped and can't be
      // started again. The owner is reconnecting, so a domain that was live is restarted too.
      if (domain?.cfId) {
        if (await checkDomain(db, saas, site, timedFetch, new Date(), 8000, true)) return { error: NOT_READY };
        if ((await readDomain(db, site))?.problem === CLOUDFLARE_GONE) return { error: GONE };
      }
      const cf = cloudflareDns(fetcher, token, signal);
      const zone = await cf.zone(dns.zone);
      if (!zone) return { error: 'Cloudflare didn’t give publiSH access to this domain. Choose the account that manages it or follow the steps below.' };
      const ownership = ownershipRecord(hostname, proof);
      const validationNames = [`_cf-custom-hostname.${hostname}`, `_acme-challenge.${hostname}`];
      // Cloudflare checks the exact labels and any ancestor delegations below the zone apex.
      const zoneName = dns.zone;
      const [records, ...delegated] = await Promise.all([cf.list(zone, hostname),
        ...[ownership.name, ...validationNames].map((name) => cf.delegated(zone, name, zoneName)),
      ]);
      if (delegated.some(Boolean)) {
        return { error: 'Some records for this address are managed in separate DNS settings. Follow the steps below.' };
      }
      // The zone is the authority for what this address serves. A public resolver can still hold the old provider's
      // parking answer for a while after a move, so it is not asked.
      const website = cloudflareWebsiteRecords(hostname, records, apex);
      // Removing the website record isn't enough where email goes to the address itself, so that is said first.
      let mail: CloudflareConflict[] = [];
      if (apex && !website.exists) {
        const [mx, cnames, wildcards] = await Promise.all([cf.ofType(zone, 'MX'), cf.ofType(zone, 'CNAME'), cf.wildcards(zone)]);
        mail = await cloudflareMailAtApex(hostname, mx, cnames, wildcards, async (name) => (await cf.list(zone, name)).length > 0);
      }
      if (mail.length) return { cloudflareConflicts: [...website.conflicts, ...mail],
        error: mail.some((record) => record.type === 'MX') ? mailAtAddress(hostname) : aliasAtAddress(hostname) };
      if (website.conflicts.length) return { cloudflareConflicts: website.conflicts,
        error: website.heldBy ? HELD_BY[website.heldBy] + (apex ? wwwInstead(hostname) : '') : apex
          ? `This address already points to a website. publiSH doesn’t change or delete that record. If you want your shop here instead, remove it in Cloudflare DNS and press Connect with Cloudflare again.${wwwInstead(hostname)}`
          : 'This address already has records. Adding the website record could stop what they do, such as email or an existing website. Review them before making any changes using the steps below.' };
      if (!website.exists) {
        const wildcards = cloudflareWildcardConflicts(await cf.wildcards(zone, hostname));
        if (wildcards.length) return { cloudflareConflicts: wildcards,
          error: 'Your domain has a catch-all record (a name that starts with *). Adding records for this address would switch it off here, which can stop email or a website. Ask your email or website provider before following the steps below.' };
      }

      // Journal each attempted create before sending it. The unique comment identifies the record even if its reply is lost.
      const cleanup = cloudflareCleanup(proof, setup.cloudflare_dns_json);
      const create = async (record: DnsRecord) => {
        if (!cleanup.records.some((r) => r.type === record.type && r.name === record.name && r.value === record.value)) {
          cleanup.records.push(record);
          await siteStatement(db, 'UPDATE shop_domain_setup SET cloudflare_dns_json = ? WHERE site = ?site AND proof = ?',
            JSON.stringify(cleanup.records), site, proof).run();
        }
        await cf.create(zone, record, cleanup.comment);
      };
      const addTxt = async (record: DnsRecord) => {
        if (!cloudflareTxtExists(await cf.list(zone, record.name), record.value)) await create(record);
      };
      await addTxt(ownership);
      if (!website.exists) await create({ type: 'CNAME', name: hostname, value: FALLBACK_ORIGIN });

      // Preserve the public ownership check before reserving the SaaS hostname. A regular check can retry once DNS propagates.
      if (!domain?.cfId) {
        const publicDns = await inspectShopDns(timedFetch, hostname, [ownership]);
        if (publicDns.records[0]?.state === 'found' && publicDns.zone === dns.zone) {
          await createHostname({ ...work, fetcher: timedFetch }, setup, domain);
        }
      }
      const current = await readDomain(db, site);
      if (current?.cfId && current.hostname === hostname && current.status !== 'verified') {
        for (const record of current.records) {
          const name = record.name.toLowerCase().replace(/\.$/, '');
          if (record.type === 'TXT' && validationNames.includes(name)) {
            await addTxt({ ...record, name });
          }
        }
      }
      // The record Cloudflare validates against is there now, so it looks again at once instead of hours from now. Only a
      // head start: a stopped hostname was restarted above, so a failure here changes nothing.
      if (current?.cfId && current.hostname === hostname && current.status !== 'verified' && !current.inUseAt) {
        await revalidateDomain(saas, current.cfId, timedFetch);
      }
      await siteStatement(db, 'UPDATE shop_domain_setup SET cloudflare_added_at = ? WHERE site = ?site AND proof = ?', Date.now(), site, proof).run();
      return {};
    });
  } catch (error) {
    return { error: error instanceof DomainProblem ? error.message : CLOUDFLARE_FALLBACK };
  }
}

async function verifyPublicRoute(db: Db, domain: SiteDomain, master: string, fetcher: typeof fetch) {
  if (domain.withdrawnAt || domain.shopRouteReady === undefined || domain.status !== 'verified' || !domain.verifiedAt ||
      Date.now() - Date.parse(domain.verifiedAt) < 90_000) return;
  // The existing forwarder lookup and stage caches must have time to see the verified address.
  const ready = await publicShopRouteWorks(domain.hostname, domain.site, master, fetcher);
  await siteStatement(db, 'UPDATE site_domains SET shop_route_ready = ? WHERE site = ?site AND cf_id = ? AND status = ?',
    ready ? 1 : 0, domain.site, domain.cfId, 'verified').run();
}

const NOTICE_COOLDOWN_MS = 24 * 60 * 60_000;

async function notifyConnected({ db, env, site }: Work, setup: Setup, recipient: string | null) {
  const email = emailBinding(env);
  if (!setup.notify_on_connect) return;
  const claim = await siteStatement(db, `UPDATE shop_domain_setup SET notify_on_connect = 0 WHERE site = ?site AND notify_on_connect = 1
    AND EXISTS (SELECT 1 FROM site_domains WHERE site = shop_domain_setup.site AND hostname = shop_domain_setup.hostname
      AND in_use_at IS NOT NULL AND status = 'verified' AND shop_route_ready = 1 AND withdrawn_at IS NULL)
    RETURNING hostname`, site).first<{ hostname: string }>();
  if (!claim || !email || !recipient) return;
  const now = Date.now();
  const notice = await siteStatement(db, `INSERT INTO shop_domain_notices (site, sent_at) VALUES (?site, ?)
    ON CONFLICT(site) DO UPDATE SET sent_at = excluded.sent_at WHERE shop_domain_notices.sent_at <= ? RETURNING site`,
    site, now, now - NOTICE_COOLDOWN_MS).first();
  if (!notice) return;
  // A send with an ambiguous outcome must not send twice. The shop page always shows the current status.
  await email.send({ from: SITES.showcase.emailFrom, to: recipient, subject: 'Your shop domain is live',
    text: `Your shop is now live at https://${claim.hostname}. You can manage the connection from Domain in your shop admin.`,
  }).catch((error) => console.error('[shop domain] connection email failed', (error as Error)?.name));
}

async function connectOption({ db, env, site, master, fetcher }: Options, apply: boolean) {
  if (!shopDomainConnectConfigured(env)) return;
  const setup = await readSetup(db, site);
  if (!setup || await readDomain(db, site) || await hasAttempt(db, site, setup.hostname)) return;
  if (await db.prepare('SELECT 1 FROM site_domains WHERE hostname = ?').bind(setup.hostname).first()) return;
  return shopDomainConnect(env, setup, site, master, fetcher ?? fetch, apply);
}

async function mutate(work: Work, input: DomainChange): Promise<DomainReply | void> {
  const { db, site, cf, master, fetcher, release } = work;
  if (input.action === 'check') await adoptBoardDomain(work);
  const [setup, domain] = await Promise.all([readSetup(db, site), readDomain(db, site)]);
  if (input.action === 'cloudflare_start' || input.action === 'cloudflare_finish') return connectCloudflare(work, input, setup, domain);
  if (input.action === 'start') {
    if (setup || domain) return;
    const proof = `publish-domain=${crypto.randomUUID()}`;
    const inspect = (host: string) => inspectShopDns(fetcher, host, [ownershipRecord(host, proof)]);
    let { hostname, bare } = input;
    let dns: DomainDns | undefined;
    // Someone who typed the bare domain gets it itself where Cloudflare runs its DNS, and www everywhere else.
    if (input.typedBare && bare) {
      const root = await inspect(bare);
      if (!root.zone) throw new DomainProblem('publiSH couldn’t look up your domain just now. Try again in a moment.');
      if (cloudflareCanAdd(bare, root)) [hostname, bare, dns] = [bare, undefined, root];
    }
    dns ??= await inspect(hostname);
    if (needsSubdomain(hostname, dns)) throw new DomainProblem(domainApexMessage(hostname));
    const editor = emailBinding(work.env) && cleanEmail((await readLedger(db)).get(site)?.editorEmail ?? '');
    const recentNotice = editor && await siteStatement(db, 'SELECT 1 FROM shop_domain_notices WHERE site = ?site AND sent_at > ?',
      site, Date.now() - NOTICE_COOLDOWN_MS).first();
    await siteStatement(db, `INSERT INTO shop_domain_setup (site, hostname, proof, bare_hostname, dns_json, checked_at, notify_on_connect)
      VALUES (?site, ?, ?, ?, ?, ?, ?)`, site, hostname, proof, bare ?? null,
      JSON.stringify(dns), Date.now(), editor && !recentNotice ? 1 : 0).run();
    return;
  }
  if (input.action === 'remove' || (input.action === 'check' && domain?.withdrawnAt)) {
    const unknown = setup && !domain?.cfId && await hasAttempt(db, site, setup.hostname);
    const error = domain ? await release(() => removeDomain(db, cf, site, fetcher)) : null;
    if (error === 'domain_removing') return;
    if (error && error !== 'domain_search_left') throw new DomainProblem(domainErrorText(error));
    await siteStatement(db, 'DELETE FROM shop_domain_setup WHERE site = ?site', site).run();
    return { error: error ? domainErrorText(error) : unknown
      ? 'The setup was removed from your shop. A Cloudflare request was interrupted. Ask publiSH to check its audit log and clean up any unused entries.'
      : undefined };
  }
  if (input.action !== 'check') return;
  if (setup) await siteStatement(db, 'UPDATE shop_domain_setup SET checked_at = ? WHERE site = ?site', Date.now(), site).run();
  if (setup && (!domain || (domain.hostname === setup.hostname && !domain.cfId))) {
    const dns = await observeDns(work, setup, domain);
    if (needsSubdomain(setup.hostname, dns)) return;
    if (dns.records[0]?.state === 'found') await createHostname(work, setup, domain);
    return;
  }
  if (!domain?.cfId) return;
  if (setup && (domain.status !== 'verified' || domain.shopRouteReady !== true)) await observeDns(work, setup, domain);
  if (!domain.checkedAt || Date.now() - Date.parse(domain.checkedAt) >= RECHECK_MS) {
    const error = await checkDomain(db, cf, site, fetcher);
    if (error) throw new DomainProblem(domainErrorText(error));
  }
  const current = await readDomain(db, site);
  if (current && current.shopRouteReady !== true) await verifyPublicRoute(db, current, master, fetcher);
  const hosted = (await readLedger(db)).get(site);
  await markInUse(db, site, stageFor(hosted));
  if (setup) await notifyConnected(work, setup, cleanEmail(hosted?.editorEmail ?? ''));
}

export async function shopDomain(options: Options, input: DomainInput): Promise<DomainReply> {
  const { db, env, site } = options;
  if (input.action === 'cloudflare_dismiss') {
    await siteStatement(db, 'DELETE FROM shop_domain_cloudflare_cleanup WHERE site = ?site AND proof = ?',
      site, `publish-domain=${input.cleanupId}`).run();
    return { view: await view(options) };
  }
  const cf = cfConfig(env);
  if (!cf) return { view: await view(options) };
  const work: Work = { ...options, cf, fetcher: options.fetcher ?? fetch };
  if (input.action === 'status') {
    // All the page asks on loading, so a board domain gets its setup here too. A held lock leaves it to the next check.
    if (await boardDomainToAdopt(db, site)) {
      await withDomainLock(db, site, () => adoptBoardDomain(work))
        .catch((error) => console.error('[shop domain] operation failed', 'adopt', (error as Error)?.name));
    }
    return { view: await view(options) };
  }
  const result = await withDomainLock(db, site, async (): Promise<Omit<DomainReply, 'view'>> => {
    try {
      if (input.action === 'connect-options' || input.action === 'connect') {
        return { connect: await connectOption(options, input.action === 'connect') };
      }
      return await mutate(work, input) ?? {};
    } catch (error) {
      if (error instanceof DomainProblem) return { error: error.message };
      console.error('[shop domain] operation failed', input.action, (error as Error)?.name);
      // connectCloudflare answers its own failures once the approval is used, so one that lands here may still have it.
      return { error: 'This step could not finish. Try again in a moment.', ...(input.action === 'cloudflare_finish' && { retryCloudflare: true }) };
    }
  });
  return { view: await view(options), ...(result ?? (input.action === 'cloudflare_finish'
    ? { retryCloudflare: true } : { error: 'Another domain update is still running. Try again in a moment.' })) };
}

/** Advance setups even when their owner has closed the page. Older attempts go first. */
export async function runShopDomainChecks(db: D1Database, env: Record<string, unknown>, fetcher = fetch) {
  const master = env.PUBLISH_HANDOFF_SECRET;
  const cf = cfConfig(env);
  if (!usableMaster(master) || !cf) return;
  await purgeExpiredDomainOAuth(db).catch(() => console.warn('[shop domain] could not clear expired Cloudflare sign-ins'));
  const { results } = await db.prepare(`SELECT s.site, s.checked_at AS checked FROM shop_domain_setup s
    LEFT JOIN site_domains d ON d.site = s.site
    WHERE d.withdrawn_at IS NULL AND (d.in_use_at IS NULL OR d.status != 'verified' OR d.shop_route_ready = 0 OR s.notify_on_connect = 1)
    UNION ALL SELECT site, unixepoch(checked_at) * 1000 FROM site_domains WHERE withdrawn_at IS NOT NULL
    ORDER BY checked, site LIMIT 4`).all<{ site: string }>();
  await Promise.all(results.map(async ({ site }) => {
    const { error } = await shopDomain({ db, env, master, site, fetcher,
      release: (remove) => releaseDomain(db, site, cf, remove),
    }, { action: 'check' });
    if (error) console.error('[shop domain] scheduled check needs attention', site);
  }));
}

/** The regular domain refresh checks Cloudflare first. Only shop-created domains also need a public probe. */
export async function refreshShopRoutes(db: Db, master: unknown) {
  if (!usableMaster(master)) return;
  const domains = [...(await readDomains(db)).values()].filter((domain) => !domain.withdrawnAt && domain.shopRouteReady !== undefined && domain.status === 'verified');
  for (const domain of domains) {
    await withDomainLock(db, domain.site, async () => {
      const current = await readDomain(db, domain.site);
      if (current) await verifyPublicRoute(db, current, master, fetch);
    }).catch((error) => console.error('[shop domain] daily route check failed', (error as Error)?.name));
  }
}

function domainErrorText(error: string) {
  switch (error) {
    case 'domain_has': case 'domain_taken': case 'domain_cloudflare': return 'This website address is already connected or reserved. Contact publiSH if you need to move it.';
    case 'domain_refused': return 'Cloudflare could not accept this domain. Check the address and try again.';
    case 'domain_search_owner': return 'This domain still has a Search Console owner. Ask publiSH to release it before removing the domain.';
    case 'domain_search_left': return 'The domain was removed. Ask publiSH to finish releasing Search Console access.';
    default: return 'The domain service could not finish this step. Try again or contact publiSH.';
  }
}
