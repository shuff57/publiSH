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

  it('the demo Worker has its own small database, no route, one bucket of its own (the free cards’ photos), one outgoing-mail binding (the owner is told when someone sends the invite form), and staging deploys never reach it', () => {
    const toml = readFileSync('wrangler.toml', 'utf8');
    // Up to the next env (scripts/new-site.mjs appends sites after it), not to the end of the file.
    const start = toml.indexOf('[env.showcase]');
    const next = toml.slice(start).search(/^\[env\.(?!showcase[.\]])/m);
    const block = toml.slice(start, next < 0 ? undefined : start + next);
    expect(block).toMatch(/^name = "publish-demo"$/m);
    expect(block).toMatch(/^SITE = "showcase"$/m);
    expect(block).toMatch(/^routes = \[\]$/m);
    expect(block).toMatch(/^database_name = "publish-demo"$/m);
    expect(block).not.toMatch(/database_name = "3d4u/);
    // Its one bucket is the makers directory's free card photos (lib/market-bucket.ts), never a hosted site's.
    expect(block.match(/\[\[env\.showcase\.r2_buckets\]\]/g)).toHaveLength(1);
    // And no other spelling of a bucket (an inline r2_buckets = [...] table) anywhere in the block.
    expect(block.match(/r2_buckets/g)).toHaveLength(1);
    expect(block).toMatch(/\[\[env\.showcase\.r2_buckets\]\]\nbinding = "MARKET"\nbucket_name = "publish-market"\n/);
    expect(block).not.toMatch(/binding = "IMAGES"/);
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
    expect(block).not.toMatch(/database_name = "(3d4u|publish-demo)/);
    // Its own card-photo bucket, never production's.
    expect(block.match(/\[\[env\.showcase-stage\.r2_buckets\]\]/g)).toHaveLength(1);
    expect(block.match(/r2_buckets/g)).toHaveLength(1);
    expect(block).toMatch(/binding = "MARKET"\nbucket_name = "publish-market-staging"\n/);
    expect(block).not.toMatch(/binding = "IMAGES"/);
    expect(block.match(/\[\[env\.showcase-stage\.send_email\]\]/g)).toHaveLength(1);
    expect(/^\[env\.([a-z0-9-]+)-staging\]$/m.test('[env.showcase-stage]')).toBe(false);
    expect(readFileSync('scripts/deploy-demo.sh', 'utf8')).toMatch(/--staging.*ENV=showcase-stage/);
    // The worker tags every staging response noindex, publiSH's included.
    expect(readFileSync('custom-worker.js', 'utf8')).toMatch(/if \(site\(\)\.showcase\) \{\s*const res =[\s\S]*?return hiddenFromSearch\(env\) \? noindex\(res\) : res;/);
  });

  // Across the WHOLE file, not one block: a later [[env.showcase.r2_buckets]], a dotted env.showcase.r2_buckets key,
  // or an inline table would each add a bucket the block checks above can't see.
  it('each publiSH env has exactly one bucket anywhere in wrangler.toml: MARKET, its own', () => {
    const want = { showcase: 'publish-market', 'showcase-stage': 'publish-market-staging' };
    const found = r2Buckets(readFileSync('wrangler.toml', 'utf8'));
    for (const [env, bucket] of Object.entries(want)) expect(found.get(env), env).toEqual([{ how: 'table', binding: 'MARKET', bucket_name: bucket }]);
  });

  it('the whole-file bucket scan sees a later table, a dotted key and an inline table', () => {
    const base = '[env.showcase]\nname = "x"\n[[env.showcase.r2_buckets]]\nbinding = "MARKET"\nbucket_name = "m"\n[env.other]\nname = "y"\n';
    expect(r2Buckets(base).get('showcase')).toHaveLength(1);
    expect(r2Buckets(`${base}[[env.showcase.r2_buckets]]\nbinding = "IMAGES"\nbucket_name = "z"\n`).get('showcase')).toHaveLength(2);
    expect(r2Buckets(`env.showcase.r2_buckets = [{ binding = "X", bucket_name = "z" }]\n${base}`).get('showcase')).toHaveLength(2);
    expect(r2Buckets(`${base}[env]\nshowcase.r2_buckets = []\n`).get('showcase')).toHaveLength(2);
    expect(r2Buckets(`${base}[env.showcase]\nr2_buckets = [\n  { binding = "X", bucket_name = "z" },\n]\n`).get('showcase')).toHaveLength(2);
    expect(r2Buckets(`${base}[env."showcase".r2_buckets]\nbinding = "X"\n`).get('showcase')).toHaveLength(2);
  });
});

/**
 * Every r2_buckets entry per env, from the whole TOML text with no parser: `[[env.<name>.r2_buckets]]` tables (with
 * their binding and bucket_name), and any other way of spelling one (a dotted key or an inline table under any
 * table, a single-bracket table) as `other`. Quoted key parts are read without their quotes.
 */
function r2Buckets(toml: string): Map<string, { how: 'table' | 'other'; binding?: string; bucket_name?: string }[]> {
  const out = new Map<string, { how: 'table' | 'other'; binding?: string; bucket_name?: string }[]>();
  const path = (s: string) => s.split('.').map((p) => p.trim().replace(/^"(.*)"$/, '$1'));
  const add = (parts: string[], entry: { how: 'table' | 'other'; binding?: string; bucket_name?: string }) => {
    if (parts.length === 3 && parts[0] === 'env' && parts[2] === 'r2_buckets') out.set(parts[1], [...(out.get(parts[1]) ?? []), entry]);
  };
  let table: string[] = [];
  let open: { how: 'table'; binding?: string; bucket_name?: string } | null = null;
  for (const raw of toml.split('\n')) {
    const line = raw.replace(/^\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const arr = /^\[\[(.+?)\]\]/.exec(line);
    const tbl = arr ? null : /^\[(.+?)\]/.exec(line);
    if (arr || tbl) {
      table = path((arr ?? tbl)![1]);
      open = null;
      if (arr) add(table, (open = { how: 'table' }));
      else add(table, { how: 'other' });
      continue;
    }
    const kv = /^((?:"[^"]*"|[A-Za-z0-9_-]+)(?:\s*\.\s*(?:"[^"]*"|[A-Za-z0-9_-]+))*)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = path(kv[1]);
    if (open && key.length === 1 && (key[0] === 'binding' || key[0] === 'bucket_name')) open[key[0]] = kv[2].trim().replace(/^"(.*)"$/, '$1');
    add([...table, ...key], { how: 'other' });
  }
  return out;
}
