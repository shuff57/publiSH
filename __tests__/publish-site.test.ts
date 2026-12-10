// publiSH's own site: the request form asks exactly what the contact service accepts, the template
// cards exist, and publiSH's Worker hands everything to the platform while keeping the old addresses.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { SITES } from '@/lib/sites';
import { TEMPLATES } from '@/components/site-sections/templates';

const FIELDS = SITES.showcase.contactFields;

describe('the request form', () => {
  it('asks what the "publish" entry of the contact service accepts', async () => {
    const sites = join(process.cwd(), '..', 'lhd-contact', 'src', 'sites.js');
    if (!existsSync(sites)) return; // the lhd-contact repo is not checked out beside this one
    const { SITES: CONTACT } = await import(pathToFileURL(sites).href);
    const entry = CONTACT.publish;
    const shape = (f: { name: string; options?: readonly string[]; required?: boolean }) => ({ name: f.name, options: f.options, required: !!f.required });
    expect(entry.fields.map(shape)).toEqual(FIELDS.map(shape));
    expect(entry.origins).toContain('https://publish.lefthanddev.com');
    expect(SITES.showcase.contactForm).toBe('publish');
  });

  it('offers every template by name', () => {
    expect(FIELDS.find((f) => f.name === 'template')!.options).toEqual([...TEMPLATES.map((t) => t.label), 'Not sure yet']);
  });
});

describe('the template cards', () => {
  it('every template has its picture', () => {
    for (const t of TEMPLATES) expect(statSync(join('public/templates/cards', `${t.key}.webp`)).size, t.key).toBeGreaterThan(2000);
  });
});

describe('the publiSH Worker', () => {
  const env = () => ({ DEMO: { fetch: vi.fn(async (r: Request) => new Response(`demo ${new URL(r.url).pathname}`)) } });
  const go = async (p: string) => {
    const { default: worker } = await import('../publish-site/worker.js');
    return worker.fetch(new Request(`https://publish.lefthanddev.com${p}`), env());
  };

  it('hands every page to the platform', async () => {
    for (const p of ['/', '/templates', '/pricing', '/start', '/demo/kiln', '/demo/kiln/view', '/_next/static/a.js', '/admin']) expect(await (await go(p)).text(), p).toBe(`demo ${p}`);
  });

  it('keeps the first static site’s addresses working', async () => {
    const loc = async (p: string) => {
      const r = await go(p);
      return [r.status, r.headers.get('location')];
    };
    expect(await loc('/gallery/')).toEqual([301, 'https://publish.lefthanddev.com/templates']);
    expect(await loc('/view/?t=kiln')).toEqual([301, 'https://publish.lefthanddev.com/demo/kiln/view']);
    expect(await loc('/view/?t=../admin')).toEqual([301, 'https://publish.lefthanddev.com/templates']);
    expect(await loc('/?template=florist')).toEqual([301, 'https://publish.lefthanddev.com/start?template=florist']);
  });

  it('is bound to publish-demo as DEMO, with no files of its own', () => {
    const toml = readFileSync('publish-site/wrangler.toml', 'utf8');
    expect(toml).toMatch(/\[\[services\]\]\nbinding = "DEMO"\nservice = "publish-demo"/);
    expect(toml).not.toContain('[assets]');
  });

  it('the demo Worker has its own small database, no bucket or route, one outgoing-mail binding (the owner is told when someone sends the invite form), and staging deploys never reach it', () => {
    const toml = readFileSync('wrangler.toml', 'utf8');
    // Up to the next env (scripts/new-site.mjs appends sites after it), not to the end of the file.
    const start = toml.indexOf('[env.showcase]');
    const next = toml.slice(start).search(/^\[env\.(?!showcase[.\]])/m);
    const block = toml.slice(start, next < 0 ? undefined : start + next);
    expect(block).toMatch(/^name = "publish-demo"$/m);
    expect(block).toMatch(/^SITE = "showcase"$/m);
    expect(block).toMatch(/^routes = \[\]$/m);
    expect(block).toMatch(/^database_name = "publish-demo"$/m);
    expect(block).not.toMatch(/r2_buckets|database_name = "3d4u/);
    // Mail is only for the owner's own notice (lib/email/send.ts sendJoinRequestAlert, to publiSH's support address).
    expect(block.match(/\[\[env\.showcase\.send_email\]\]/g)).toHaveLength(1);
    // deploy-staging.sh `all` deploys only envs named <key>-staging.
    expect(/^\[env\.([a-z0-9-]+)-staging\]$/m.test('[env.showcase]')).toBe(false);
  });

  it('publiSH has its own staging copy: same site, its own database, out of search engines, never a hosted-site deploy', () => {
    const toml = readFileSync('wrangler.toml', 'utf8');
    const start = toml.indexOf('[env.showcase-stage]');
    expect(start).toBeGreaterThan(-1);
    const next = toml.slice(start).search(/^\[env\.(?!showcase-stage[.\]])/m);
    const block = toml.slice(start, next < 0 ? undefined : start + next);
    expect(block).toMatch(/^name = "publish-staging"$/m);
    expect(block).toMatch(/^SITE = "showcase"$/m);
    expect(block).toMatch(/^SHOP_ENV = "staging"$/m);
    expect(block).toMatch(/^routes = \[\]$/m);
    expect(block).toMatch(/^database_name = "publish-staging"$/m);
    expect(block).not.toMatch(/r2_buckets|database_name = "(3d4u|publish-demo)/);
    expect(block.match(/\[\[env\.showcase-stage\.send_email\]\]/g)).toHaveLength(1);
    expect(/^\[env\.([a-z0-9-]+)-staging\]$/m.test('[env.showcase-stage]')).toBe(false);
    expect(readFileSync('scripts/deploy-demo.sh', 'utf8')).toMatch(/--staging.*ENV=showcase-stage/);
    // The worker tags every staging response noindex, publiSH's included.
    expect(readFileSync('custom-worker.js', 'utf8')).toMatch(/if \(site\(\)\.showcase\) \{[^}]*hiddenFromSearch\(env\) \? noindex/);
  });
});
