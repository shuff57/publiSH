#!/usr/bin/env tsx
/**
 * The look a new site starts with (lib/site-look.ts), worked out before it is saved:
 *
 *   npx tsx scripts/site-look.ts --from https://their-old-site.example     the old site's style, inherited
 *   npx tsx scripts/site-look.ts --template portfolio                       no old site: the template's look
 *   npx tsx scripts/site-look.ts --look lhd,lhd,square                      by hand (palette,fonts,buttons[,accent])
 *   ... [--json]                                                            for scripts/new-site.mjs
 *
 * --look wins over --from, and --from over --template. It prints the pick, a reason for each part, what of the
 * old style publiSH can't show, and the SQL that saves it. It only reads (the old site's page and stylesheets);
 * the create scripts run the SQL.
 */
import { lookFromStyle, lookGaps, lookSql, parseLookSpec, readStyle, templateLook } from '../lib/site-look';
import type { SiteTheme } from '../lib/site-theme';

const MAX_HTML = 2_000_000;
const MAX_CSS = 1_000_000;
const MAX_SHEETS = 12;

async function get(url: string, max: number): Promise<string | null> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'publiSH site-look', accept: 'text/html,text/css,*/*' } });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > max ? text.slice(0, max) : text;
  } catch {
    return null;
  }
}

/** An old site's CSS: its <style> blocks, its stylesheets and their @imports (one level), in page order. */
export async function fetchSiteCss(from: string): Promise<{ css: string; sheets: string[] }> {
  const page = new URL(from);
  if (page.protocol !== 'https:' && page.protocol !== 'http:') throw new Error('--from must be an http(s) address');
  const html = await get(page.href, MAX_HTML);
  if (html === null) throw new Error(`${page.href} did not answer with a page`);
  const parts: string[] = [];
  const sheets: string[] = [];
  const tags = html.match(/<link\b[^>]*>|<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? [];
  for (const tag of tags) {
    if (/^<style/i.test(tag)) {
      parts.push(tag.replace(/^<style\b[^>]*>|<\/style>$/gi, ''));
      continue;
    }
    if (!/rel=["']?[^"'>]*\bstylesheet\b/i.test(tag) || sheets.length >= MAX_SHEETS) continue;
    const href = /href=["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!href) continue;
    const at = new URL(href.replace(/&amp;/g, '&'), page);
    // Web font services only name families (fonts.googleapis.com/css2?family=Bricolage+Grotesque): keep the names.
    if (/fonts\.googleapis\.com/i.test(at.host)) {
      for (const f of at.searchParams.getAll('family')) parts.push(`/* font */ .gf { font-family: "${f.split(':')[0].replace(/\+/g, ' ')}"; }`);
      continue;
    }
    sheets.push(at.href);
  }
  for (const href of sheets.slice()) {
    const css = await get(href, MAX_CSS);
    if (css === null) continue;
    for (const m of css.matchAll(/@import\s+(?:url\()?["']?([^"')\s;]+)/gi)) {
      if (sheets.length >= MAX_SHEETS) break;
      const imp = new URL(m[1], href).href;
      if (/fonts\.googleapis\.com/i.test(imp)) continue;
      const more = await get(imp, MAX_CSS);
      if (more !== null) {
        sheets.push(imp);
        parts.push(more);
      }
    }
    parts.push(css);
  }
  return { css: parts.join('\n'), sheets };
}

export interface LookAnswer {
  source: 'look' | 'from' | 'template' | 'none';
  theme: SiteTheme | null;
  reasons: string[];
  gaps: string[];
  sql: string | null;
}

export async function siteLook(o: { from?: string; template?: string; look?: string }): Promise<LookAnswer> {
  if (o.look) {
    const v = parseLookSpec(o.look);
    if (!v.ok) throw new Error(v.error);
    return { source: 'look', theme: v.value, reasons: [`Chosen by hand: ${o.look}.`], gaps: [], sql: lookSql(v.value) };
  }
  if (o.from) {
    const { css, sheets } = await fetchSiteCss(o.from);
    if (!css.trim()) throw new Error(`${o.from} has no CSS to read`);
    const picked = lookFromStyle(readStyle(css));
    return { source: 'from', theme: picked.theme, reasons: [`Read ${o.from} and ${sheets.length} stylesheet(s).`, ...picked.reasons], gaps: lookGaps(css), sql: lookSql(picked.theme) };
  }
  const t = o.template ? templateLook(o.template) : null;
  if (t) return { source: 'template', theme: t, reasons: [`No old site: the ${o.template} template's look.`], gaps: [], sql: lookSql(t) };
  return { source: 'none', theme: null, reasons: ['No old site, no look and no known template: nothing saved.'], gaps: [], sql: null };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const answer = await siteLook({ from: arg('from'), template: arg('template'), look: arg('look') });
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(answer));
    return;
  }
  const t = answer.theme;
  console.log(t ? `Look: palette ${t.palette}, accent ${t.accent ?? '(the palette’s)'}, fonts ${t.fonts}, buttons ${t.buttons}` : 'Look: none');
  for (const r of answer.reasons) console.log(`  ${r}`);
  if (answer.gaps.length) {
    console.log('Not carried over (publiSH has no option for it yet):');
    for (const g of answer.gaps) console.log(`  ${g}`);
  }
  if (answer.sql) console.log(`\n${answer.sql}`);
}

if (process.argv[1]?.endsWith('site-look.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
