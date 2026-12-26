import { build } from 'esbuild';
import { Miniflare, Response as WorkerResponse, type Request as WorkerRequest } from 'miniflare';
import { expect, it } from 'vitest';

it('exchanges and revokes the token and writes DNS using real Workers fetch with redirects blocked', async () => {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { withDomainOAuthToken } from './lib/shop-domain-cloudflare-oauth';
      import { cloudflareDns } from './lib/shop-domain-cloudflare-dns';
      export default {
        async fetch(request) {
          try {
            await withDomainOAuthToken({ id: 'test', secret: 'test' }, { code: 'code', verifier: 'verifier' }, fetch,
              async (token, signal) => {
                const dns = cloudflareDns(fetch, token, signal);
                const zone = await dns.zone('example.com');
                if (new URL(request.url).pathname === '/redirect') {
                  await dns.list(zone, 'redirect.example.com');
                  return;
                }
                await dns.delegated(zone, '_publish.www.example.com', 'example.com');
                await dns.wildcards(zone, 'www.example.com');
                await dns.create(zone, { type: 'CNAME', name: 'www.example.com', value: 'sites.lefthanddev.com' }, 'test');
              });
            return new Response('success');
          } catch {
            return new Response('blocked', { status: 502 });
          }
        },
      };
    ` },
    bundle: true, format: 'esm', write: false, target: 'es2022',
  });
  const sent: string[] = [];
  const zone = 'b'.repeat(32);
  const mf = new Miniflare({
    modules: true, script: outputFiles[0].text, compatibilityDate: '2026-03-01',
    outboundService: async (request: WorkerRequest) => {
      const url = new URL(request.url);
      sent.push(`${request.method} ${url.pathname}`);
      if (url.pathname === '/oauth2/token') {
        expect(request.headers.get('content-type')).toMatch(/^application\/x-www-form-urlencoded/);
        const form = new URLSearchParams(await request.text());
        expect(form.get('code_verifier')).toBe('verifier');
        return WorkerResponse.json({ access_token: 'test-token', expires_in: 60 });
      }
      if (url.pathname === '/oauth2/revoke') return new WorkerResponse();
      expect(request.headers.get('authorization')).toBe('Bearer test-token');
      if (url.pathname.endsWith('/zones')) {
        return WorkerResponse.json({ success: true, result: [{ id: zone, name: 'example.com', status: 'active', type: 'full' }] });
      }
      if (request.method === 'POST') return WorkerResponse.json({ success: true, result: { id: 'record' } });
      if (url.searchParams.get('shadowing_name') === '_publish.www.example.com') {
        expect(url.searchParams.get('type')).toBe('NS');
      }
      if (url.searchParams.get('name.exact') === 'redirect.example.com') {
        return new WorkerResponse(null, { status: 302, headers: { location: 'https://api.cloudflare.com/unexpected' } });
      }
      return WorkerResponse.json({ success: true, result: [] });
    },
  });
  try {
    const ok = await mf.dispatchFetch('http://localhost/');
    expect(await ok.text()).toBe('success');
    const rejected = await mf.dispatchFetch('http://localhost/redirect');
    expect(rejected.status).toBe(502);
    expect(await rejected.text()).toBe('blocked');
    expect(sent).toEqual([
      'POST /oauth2/token', 'GET /client/v4/zones', `GET /client/v4/zones/${zone}/dns_records`,
      `GET /client/v4/zones/${zone}/dns_records`, `POST /client/v4/zones/${zone}/dns_records`, 'POST /oauth2/revoke',
      'POST /oauth2/token', 'GET /client/v4/zones', `GET /client/v4/zones/${zone}/dns_records`, 'POST /oauth2/revoke',
    ]);
  } finally {
    await mf.dispose();
  }
}, 20_000);
