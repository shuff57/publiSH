#!/usr/bin/env -S npx tsx
// Puts a launched site into Google Search Console (decided 2026-12-08: a script at launch).
//
//   npm run google -- <domain> [--owner client@gmail.com] [--apply]
//
// 1. Google gives a verification code for the domain (Site Verification API, DNS TXT).
// 2. The code goes into the domain's DNS on Cloudflare as a TXT record (skipped if it is there).
// 3. Once DNS shows it, Google verifies the domain; the site is added to Search Console as a domain
//    property and its sitemap (https://<domain>/sitemap.xml) is submitted.
// 4. --owner adds the client's own Google account as an owner, so they see it in their Search Console.
//
// Without --apply it only says what it would do. Nothing is stored: you sign in to Google in the
// browser on each run (a loopback sign-in with PKCE; the access token lives only in this process), and
// the Cloudflare API token (Zone → DNS → Edit, for that zone) is read from a file whose path is given
// in CLOUDFLARE_DNS_TOKEN_FILE, as request_secret hands it over. The Google OAuth client (a "Desktop
// app" in the Google Cloud project with both APIs on) comes from GOOGLE_OAUTH_CLIENT_FILE, the JSON
// Google lets you download. docs/RUNBOOK.md section 16 has the one-time setup.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SCOPES = ['https://www.googleapis.com/auth/siteverification', 'https://www.googleapis.com/auth/webmasters'];

const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface Args {
  domain: string;
  owner: string | null;
  apply: boolean;
}

export function parseArgs(argv: string[]): Args {
  let domain = '';
  let owner: string | null = null;
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') apply = true;
    else if (a === '--owner') owner = (argv[++i] ?? '').trim().toLowerCase();
    else if (!a.startsWith('--') && !domain) domain = a.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!DOMAIN.test(domain)) throw new Error('Give the site’s domain, like example.com.');
  if (owner !== null && !EMAIL.test(owner)) throw new Error('--owner must be an email address (the client’s Google account).');
  return { domain, owner, apply };
}

/** Search Console's name for a domain property. */
export const scSite = (domain: string) => `sc-domain:${domain}`;
export const sitemapUrl = (domain: string) => `https://${domain}/sitemap.xml`;

/** The apex zone a domain belongs to on Cloudflare: its last two labels (enough for .com, .org, .shop). */
export const zoneOf = (domain: string) => domain.split('.').slice(-2).join('.');

/** The Cloudflare TXT record that carries Google's code. */
export function txtRecord(domain: string, token: string) {
  return { type: 'TXT', name: domain, content: `"${token}"`, ttl: 300, comment: 'Google Search Console verification (publiSH)' };
}

/** PKCE: a verifier and its S256 challenge. */
export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

// ── Google ───────────────────────────────────────────────────────────────────────────────────

interface OAuthClient {
  client_id: string;
  client_secret: string;
}

function readOAuthClient(): OAuthClient {
  const f = process.env.GOOGLE_OAUTH_CLIENT_FILE;
  if (!f) throw new Error('Set GOOGLE_OAUTH_CLIENT_FILE to the OAuth client JSON (Desktop app) downloaded from Google Cloud.');
  const j = JSON.parse(readFileSync(f, 'utf8')) as { installed?: OAuthClient; web?: OAuthClient };
  const c = j.installed ?? j.web;
  if (!c?.client_id || !c.client_secret) throw new Error('That file is not a Google OAuth client.');
  return c;
}

/** Signs in to Google in the browser (loopback + PKCE). The token is kept in memory only. */
async function googleToken(): Promise<string> {
  const client = readOAuthClient();
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    // The port must be read while the server listens: after close() server.address() is null, and a
    // token request with a different redirect_uri than the sign-in is refused by Google.
    let port = 0;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/callback') return void res.writeHead(404).end();
      const code = url.searchParams.get('code');
      if (!code || url.searchParams.get('state') !== state) {
        res.writeHead(400).end('Sign-in failed. Close this tab and run the script again.');
        server.close();
        return reject(new Error('Google sign-in was cancelled or did not match.'));
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Signed in. You can close this tab and go back to the terminal.');
      server.close();
      try {
        const r = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: `http://127.0.0.1:${port}/callback`, grant_type: 'authorization_code', code_verifier: verifier }),
        });
        const j = (await r.json()) as { access_token?: string; error_description?: string };
        if (!j.access_token) throw new Error(j.error_description ?? 'Google did not give a token.');
        resolve(j.access_token);
      } catch (err) {
        reject(err);
      }
    });
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as { port: number }).port;
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: `http://127.0.0.1:${port}/callback`, response_type: 'code', scope: SCOPES.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'consent' }).toString();
      console.log(`\nSign in to Google in your browser (it should open by itself):\n  ${auth}\n`);
      execFile('xdg-open', [auth.toString()], () => {});
    });
  });
}

async function google(token: string, method: string, url: string, body?: unknown) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`Google ${r.status} on ${method} ${url.replace(/\?.*$/, '')}: ${text.slice(0, 300)}`);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

// ── Cloudflare ───────────────────────────────────────────────────────────────────────────────

function cfToken(): string {
  const f = process.env.CLOUDFLARE_DNS_TOKEN_FILE;
  if (!f) throw new Error('Set CLOUDFLARE_DNS_TOKEN_FILE to a file holding a Cloudflare API token with DNS edit on the zone.');
  return readFileSync(f, 'utf8').trim();
}

async function cf(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = (await r.json()) as { success: boolean; result: unknown; errors?: { message: string }[] };
  if (!j.success) throw new Error(`Cloudflare ${method} ${path}: ${(j.errors ?? []).map((e) => e.message).join('; ')}`);
  return j.result;
}

/** Waits until public DNS (Cloudflare's DoH) shows the TXT value. */
async function waitForTxt(domain: string, token: string, tries = 30): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=TXT`, { headers: { accept: 'application/dns-json' } });
    const j = (await r.json()) as { Answer?: { data: string }[] };
    if ((j.Answer ?? []).some((a) => a.data.replace(/"/g, '') === token)) return true;
    await new Promise((res) => setTimeout(res, 10_000));
  }
  return false;
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const zone = zoneOf(a.domain);
  console.log(`Domain: ${a.domain} (Cloudflare zone ${zone})`);
  console.log(`Search Console property: ${scSite(a.domain)}; sitemap ${sitemapUrl(a.domain)}`);
  if (a.owner) console.log(`Client owner: ${a.owner}`);
  if (!a.apply) {
    console.log('\nDry run: nothing done. Add --apply (with GOOGLE_OAUTH_CLIENT_FILE and CLOUDFLARE_DNS_TOKEN_FILE set) to do it.');
    return;
  }
  const site = await fetch(sitemapUrl(a.domain)).then((r) => r.status).catch(() => 0);
  if (site !== 200) throw new Error(`${sitemapUrl(a.domain)} answered ${site}. Launch the site (Go Live) first: the sitemap is empty until then.`);

  const g = await googleToken();
  const v = 'https://www.googleapis.com/siteVerification/v1';
  const { token } = (await google(g, 'POST', `${v}/token`, { site: { type: 'INET_DOMAIN', identifier: a.domain }, verificationMethod: 'DNS_TXT' })) as { token: string };
  console.log('1. Google’s verification code received.');

  const cfKey = cfToken();
  const zones = (await cf(cfKey, 'GET', `/zones?name=${encodeURIComponent(zone)}`)) as { id: string }[];
  if (!zones[0]) throw new Error(`Zone ${zone} is not on this Cloudflare account (or the token cannot see it).`);
  const records = (await cf(cfKey, 'GET', `/zones/${zones[0].id}/dns_records?type=TXT&name=${encodeURIComponent(a.domain)}`)) as { content: string }[];
  if (records.some((r) => r.content.replace(/"/g, '') === token)) console.log('2. The TXT record is already in DNS.');
  else {
    await cf(cfKey, 'POST', `/zones/${zones[0].id}/dns_records`, txtRecord(a.domain, token));
    console.log('2. TXT record added on Cloudflare.');
  }
  if (!(await waitForTxt(a.domain, token))) throw new Error('DNS does not show the record yet. Run the script again in a few minutes; it picks up from here.');

  const res = (await google(g, 'POST', `${v}/webResource?verificationMethod=DNS_TXT`, { site: { type: 'INET_DOMAIN', identifier: a.domain } })) as { id: string; owners?: string[] };
  console.log('3. Verified with Google.');
  const wm = 'https://www.googleapis.com/webmasters/v3/sites';
  await google(g, 'PUT', `${wm}/${encodeURIComponent(scSite(a.domain))}`);
  await google(g, 'PUT', `${wm}/${encodeURIComponent(scSite(a.domain))}/sitemaps/${encodeURIComponent(sitemapUrl(a.domain))}`);
  console.log('   Added to Search Console, sitemap submitted.');

  if (a.owner) {
    const owners = [...new Set([...(res.owners ?? []), a.owner])];
    await google(g, 'PUT', `${v}/webResource/${encodeURIComponent(res.id)}`, { site: { type: 'INET_DOMAIN', identifier: a.domain }, owners });
    console.log(`4. ${a.owner} added as an owner. They see the site in their own Search Console.`);
  }
  console.log('\nDone. Keep the TXT record: Google checks it again from time to time.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`\n${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
