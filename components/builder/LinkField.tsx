'use client';

import { useId, useState } from 'react';
import { safeHref } from '@/lib/builder/rich-text';
import { buildTarget, describeTarget, LINK_KINDS, parseTarget, sectionOptions, type LinkKind, type LinkParts, type PageChoice, type SectionChoice } from './link-target';

const ALL_KINDS: readonly LinkKind[] = LINK_KINDS.map((k) => k.kind);
import styles from './LinkField.module.css';

const PLACEHOLDER: Record<'phone' | 'email' | 'web', string> = { phone: '555 0100', email: 'name@example.com', web: 'https://example.com' };

/** Why a typed value cannot be saved, in words, or null. */
function problemFor(href: string): string | null {
  if (!href || safeHref(href)) return null;
  if (href.startsWith('tel:')) return 'A phone number uses digits, spaces, + ( ) . - and is at least 5 long.';
  if (href.startsWith('mailto:')) return 'An email address looks like name@example.com.';
  return 'Start a web address with https://, or with / for a page on this site.';
}

/**
 * Where a button goes, chosen the way an owner thinks of it: a page of the site (by name), a section of this
 * page (by name), a phone number, an email address or a web address. The stored value stays the plain string
 * it always was ("/custom#form", "#form", "tel:…", "mailto:…", "https://…"); a value the lists do not know
 * shows in the web address box as written, so nothing saved is lost.
 *
 * `kinds`: the choices offered (all five by default); a place with no "this page", like a menu shown on every
 * page, leaves out 'section'. Only the radios change: a stored value reads and writes back exactly as before.
 * `emptyNote`: the line under the picker while nothing is chosen, when "Choose where the button goes" is not
 * what this box is for.
 */
export default function LinkField({ label = 'Goes to', value, onChange, pages, sections, kinds = ALL_KINDS, emptyNote }: { label?: string; value: string; onChange: (href: string) => void; pages: readonly PageChoice[]; sections: readonly SectionChoice[]; kinds?: readonly LinkKind[]; emptyNote?: string }) {
  const id = useId();
  const [mine, setMine] = useState<{ kind: LinkKind; href: string }>(() => ({ kind: parseTarget(value, pages, sections).kind, href: value }));
  // A value that changed from outside (undo, another section) is read again; one we wrote keeps the kind chosen.
  let kind = mine.kind;
  if (value !== mine.href) {
    kind = parseTarget(value, pages, sections).kind;
    setMine({ kind, href: value });
  }
  const parts = parseTarget(value, pages, sections);
  const here: LinkParts = parts.kind === kind ? parts : { kind, path: '', anchor: '', text: kind === 'web' ? value : '' };

  function emit(next: LinkParts) {
    const href = buildTarget(next);
    setMine({ kind: next.kind, href });
    onChange(href);
  }
  function pickKind(k: LinkKind) {
    if (k === kind) return;
    // A different kind starts empty: its old value would not mean the same thing.
    setMine({ kind: k, href: '' });
    onChange('');
  }

  const sectionList = sectionOptions(sections, here.anchor);
  const problem = problemFor(value);
  const describeId = `${id}-says`;
  const hasPage = pages.some((p) => p.href === here.path);

  return (
    <fieldset className={styles.target}>
      <legend className={styles.legend}>{label}</legend>
      <div className={styles.kinds}>
        {LINK_KINDS.filter((k) => kinds.includes(k.kind) || k.kind === kind).map((k) => (
          <label key={k.kind} className={styles.kind}>
            <input type="radio" name={`${id}-kind`} value={k.kind} checked={kind === k.kind} onChange={() => pickKind(k.kind)} />
            <span>{k.label}</span>
          </label>
        ))}
      </div>

      {kind === 'page' && (
        <>
          <div className={styles.field}>
            <label htmlFor={`${id}-page`} className={styles.sub}>Page</label>
            <select id={`${id}-page`} className={styles.control} value={hasPage ? here.path : ''} aria-describedby={describeId} onChange={(e) => emit({ ...here, kind: 'page', path: e.target.value })}>
              <option value="">Choose a page…</option>
              {pages.map((p) => (
                <option key={p.href} value={p.href}>{p.label}</option>
              ))}
            </select>
          </div>
          {hasPage && (
            <div className={styles.field}>
              <label htmlFor={`${id}-jump`} className={styles.sub}>Jump to a section on that page (optional)</label>
              <input
                id={`${id}-jump`}
                className={styles.control}
                value={here.anchor}
                placeholder="its link name, e.g. form"
                spellCheck={false}
                autoCapitalize="none"
                aria-describedby={describeId}
                onChange={(e) => emit({ ...here, kind: 'page', anchor: e.target.value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') })}
              />
            </div>
          )}
        </>
      )}

      {kind === 'section' && (
        <div className={styles.field}>
          <label htmlFor={`${id}-section`} className={styles.sub}>Section</label>
          {sectionList.length > 0 ? (
            <select id={`${id}-section`} className={styles.control} value={here.anchor} aria-describedby={describeId} onChange={(e) => emit({ ...here, kind: 'section', anchor: e.target.value })}>
              <option value="">Choose a section…</option>
              {sectionList.map((s) => (
                <option key={`${s.anchor}-${s.label}`} value={s.anchor} disabled={!s.anchor}>
                  {s.anchor ? s.label : `${s.label} (give it a link name first)`}
                </option>
              ))}
            </select>
          ) : (
            <p id={`${id}-section`} className={styles.says}>This page has no sections yet.</p>
          )}
        </div>
      )}

      {kind === 'phone' && (
        <div className={styles.field}>
          <label htmlFor={`${id}-text`} className={styles.sub}>Phone number</label>
          <input id={`${id}-text`} className={styles.control} type="tel" inputMode="tel" autoComplete="off" value={here.text} placeholder={PLACEHOLDER.phone} aria-describedby={describeId} onChange={(e) => emit({ ...here, kind: 'phone', text: e.target.value })} />
        </div>
      )}

      {kind === 'email' && (
        <div className={styles.field}>
          <label htmlFor={`${id}-text`} className={styles.sub}>Email address</label>
          <input id={`${id}-text`} className={styles.control} type="text" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={here.text} placeholder={PLACEHOLDER.email} aria-describedby={describeId} onChange={(e) => emit({ ...here, kind: 'email', text: e.target.value })} />
        </div>
      )}

      {kind === 'web' && (
        <div className={styles.field}>
          <label htmlFor={`${id}-text`} className={styles.sub}>Web address</label>
          <input id={`${id}-text`} className={styles.control} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={here.text} placeholder={PLACEHOLDER.web} aria-describedby={describeId} onChange={(e) => emit({ ...here, kind: 'web', text: e.target.value })} />
        </div>
      )}

      <p id={describeId} className={styles.says} aria-live="polite">{!value && emptyNote ? emptyNote : describeTarget(value, pages, sections)}</p>
      {problem && <p className={styles.problem}>{problem}</p>}
    </fieldset>
  );
}
