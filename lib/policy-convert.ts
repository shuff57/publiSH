// Turns a policy page's markup into blocks (lib/policy-blocks.ts), for "Make my own copy" in Admin → Policies.
// It walks the element tree the page's body returns; it never renders it. In particular it never calls
// next/link (on the server that is a client reference, and calling one throws): any element with an href is
// a link, whatever its type. It accepts only the small set of tags the policy pages use and throws on anything
// else, so a new kind of markup fails loudly (the round-trip test) instead of being dropped from someone's copy.
import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import LegalPage from '@/components/LegalPage';
import { safeHref } from './builder/rich-text';
import type { Block } from './policy-blocks';

type El = { type: unknown; props: Record<string, unknown> };

const fail = (what: string): never => {
  throw new Error(`policy-convert: ${what}`);
};

/** A text that would be read as a mark when the copy is shown cannot be carried as it is. */
function plain(t: string): string {
  if (t.includes('*')) fail(`text contains "*": ${t.slice(0, 60)}`);
  if (/\[[^\]\n]+\]\([^)\s]+\)/.test(t)) fail(`text looks like a link: ${t.slice(0, 60)}`);
  if (/\n\s*\n/.test(t)) fail('text contains a blank line');
  return t;
}

function inline(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string') return plain(node);
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(inline).join('');
  if (!isValidElement(node)) return fail(`unexpected inline node ${String(node)}`);
  const { type, props } = node as unknown as El;
  const kids = (props.children ?? null) as ReactNode;
  // Any element with an href is a link (a, or next/link, which must not be called).
  if (typeof props.href === 'string') {
    const href = props.href;
    if (!safeHref(href) || /[)\s]/.test(href)) fail(`link not allowed: ${href}`);
    const label = inline(kids);
    if (label === '' || /[\]\n]/.test(label)) fail(`link text not allowed: ${label}`);
    return `[${label}](${href})`;
  }
  if (type === Fragment) return inline(kids);
  if (type === 'strong' || type === 'em') {
    const mark = type === 'strong' ? '**' : '*';
    const inner = inline(kids);
    if (inner === '' || (type === 'em' && /^\s|\s$/.test(inner))) fail(`${String(type)} with no words or edge spaces`);
    return `${mark}${inner}${mark}`;
  }
  // Cookie names and the like: kept as plain words (the copy has no code style).
  if (type === 'code') return inline(kids);
  return fail(`unexpected inline <${typeof type === 'string' ? type : 'component'}>`);
}

const tidy = (s: string) => s.replace(/[ \t]+\n/g, '\n').trim();

function collect(node: ReactNode, out: Block[]): void {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (typeof node === 'string' || typeof node === 'number') {
    if (String(node).trim() !== '') fail(`loose text between blocks: ${String(node).slice(0, 60)}`);
    return;
  }
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out);
    return;
  }
  if (!isValidElement(node)) return fail(`unexpected node ${String(node)}`);
  const { type, props } = node as unknown as El;
  const kids = (props.children ?? null) as ReactNode;
  if (type === Fragment || type === LegalPage || type === 'section') return collect(kids, out);
  if (type === 'h2') {
    const text = tidy(inline(kids));
    if (text === '' || text.includes('\n')) fail('empty or multi-line heading');
    out.push({ t: 'h2', text, ...(typeof props.id === 'string' ? { id: props.id } : {}) });
    return;
  }
  if (type === 'p') {
    // The preview note is not part of a policy (an admin reading another pack).
    if (props.role === 'note') fail('the preview note must not be part of a copy');
    const text = tidy(inline(kids));
    if (text !== '') out.push({ t: 'p', text });
    return;
  }
  if (type === 'ul') {
    const items: string[] = [];
    const take = (n: ReactNode): void => {
      for (const li of Children.toArray(n)) {
        if (typeof li === 'string' || typeof li === 'number') {
          if (String(li).trim() !== '') fail('loose text in a list');
          continue;
        }
        const el = li as unknown as El;
        if (el.type === Fragment) take((el.props.children ?? null) as ReactNode);
        else if (el.type !== 'li') fail('a list holds only items');
        else {
          const text = tidy(inline((el.props.children ?? null) as ReactNode));
          if (text !== '') items.push(text);
        }
      }
    };
    take(kids);
    if (items.length) out.push({ t: 'ul', items });
    return;
  }
  return fail(`unexpected block <${typeof type === 'string' ? type : 'component'}>`);
}

/** The blocks of a body's markup (what a page's body function returns). Call it inside withPolicyTokens. */
export function elementToBlocks(root: ReactNode): Block[] {
  const out: Block[] = [];
  collect(root, out);
  if (out.length === 0) fail('no blocks');
  return out;
}
