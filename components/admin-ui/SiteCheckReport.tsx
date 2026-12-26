'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowClockwise } from '@phosphor-icons/react';
import type { SiteCheckPage, SiteFinding } from '@/lib/site-check';
import ReviewAi, { type RenderReviewFindings } from '@/components/site-sections/ReviewAi';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './SiteCheckReport.module.css';
import { checkedAgoLine, checkedPagesLine, fixCountLine, reviewCountLine } from './site-check-summary';

const viewports = [{ width: 390, name: 'phone' }, { width: 1280, name: 'desktop' }] as const;
type Viewport = (typeof viewports)[number];
type Measurement = { checked: true; overflow: boolean } | { checked: false };

function measure(page: SiteCheckPage, viewport: Viewport, signal: AbortSignal): Promise<Measurement> {
  if (signal.aborted) return Promise.resolve({ checked: false });
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.className = styles.frame;
    frame.width = String(viewport.width);
    frame.height = '880';
    frame.title = `Layout check for ${page.name}`;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    // Static, same-origin rendering. Forms and scripts stay inactive in a layout check.
    frame.setAttribute('sandbox', 'allow-same-origin');
    const end = (result: Measurement) => {
      clearTimeout(deadline);
      signal.removeEventListener('abort', abort);
      frame.remove();
      resolve(result);
    };
    const abort = () => end({ checked: false });
    const deadline = setTimeout(abort, 7000);
    signal.addEventListener('abort', abort, { once: true });
    frame.addEventListener('error', abort, { once: true });
    frame.addEventListener('load', () => {
      try {
        const doc = frame.contentDocument;
        if (!doc?.querySelector('[data-site-audit]')) return abort();
        const inspect = () => {
          if (signal.aborted || !frame.isConnected) return;
          const root = doc.documentElement;
          end({ checked: true, overflow: Math.max(root.scrollWidth, doc.body.scrollWidth) > root.clientWidth + 2 });
        };
        // Font metrics matter to overflow. If a font stalls, use the rendered fallback.
        const fallback = setTimeout(inspect, 500);
        void doc.fonts.ready.then(() => {
          clearTimeout(fallback);
          inspect();
        });
      } catch {
        abort();
      }
    }, { once: true });
    frame.src = `/builder/${encodeURIComponent(page.key)}?audit=1`;
    document.body.appendChild(frame);
  });
}

interface Props {
  pages: SiteCheckPage[];
  findings: SiteFinding[];
  unavailable: string[];
  ai?: boolean;
}

interface LayoutResult {
  findings: SiteFinding[];
  unmeasured: string[];
  completed: number;
}

const empty: LayoutResult = { findings: [], unmeasured: [], completed: 0 };

const findingId = (item: SiteFinding) => `${item.title}:${item.detail}:${item.pages.map((page) => page.href).join(',')}`;

function Findings({ heading, entries, ai, suggestionFor }: {
  heading: string; entries: SiteFinding[]; ai?: boolean; suggestionFor: (id: string) => ReactNode;
}) {
  if (!entries.length) return null;
  return (
    <section className={ui.section} aria-label={heading}>
      <h2 className={ui.sectionTitle}>{heading} <span className={styles.count}>{entries.length}</span></h2>
      <ul className={styles.findings}>
        {entries.map((item) => (
          <li key={findingId(item)} className={styles.finding}>
            {/* One problem, one row: what is wrong, and the way to fix it. */}
            <div className={styles.findingRow}>
              <div className={styles.findingText}>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
              </div>
              <ul className={styles.links}>
                {item.pages.map((page) => (
                  <li key={page.href}><Link href={page.href} prefetch={false} className={ui.secondary}>{item.priority === 'fix' ? `Fix it on ${page.name}` : `Open ${page.name}`}</Link></li>
                ))}
              </ul>
            </div>
            {suggestionFor(findingId(item)) ?? (ai && (
              <ReviewAi label="Suggest a fix with AI" targets={[{ kind: 'guide', label: item.title, finding: `${item.title}. ${item.detail}` }]} />
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The hidden layout frames start once this page has its own fonts and has finished loading: started earlier, they
 * compete with the admin's typeface for the first paint and the page can show in a stand-in font.
 */
async function pageSettled(signal: AbortSignal): Promise<void> {
  if (document.readyState !== 'complete') {
    await new Promise<void>((resolve) => {
      window.addEventListener('load', () => resolve(), { once: true });
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }
  await document.fonts?.ready;
}

export default function SiteCheckReport({ pages, findings, unavailable, ai }: Props) {
  const router = useRouter();
  const [layout, setLayout] = useState(empty);
  /** Check again: a new run (the server's findings come again with router.refresh()). */
  const [run, setRun] = useState(0);
  /** When the last run finished (this browser's clock), and the time now, for "Checked 2 minutes ago". Both client-only. */
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function scan() {
      // Each run starts from nothing: a run again must not add its findings to the last one's.
      setLayout(empty);
      setCheckedAt(null);
      await pageSettled(signal);
      // Check a small group at a time so the owner can keep using the site while it runs.
      for (let i = 0; i < pages.length && !signal.aborted; i += 3) {
        const batch = await Promise.all(pages.slice(i, i + 3).map(async (page) => {
          const [phone, desktop] = await Promise.all(viewports.map((viewport) => measure(page, viewport, signal)));
          const overflow = [phone, desktop].flatMap((result, index) => result.checked && result.overflow ? [viewports[index].name] : []);
          const missed = [phone, desktop].flatMap((result, index) => !result.checked ? [viewports[index].name] : []);
          const finding: SiteFinding | null = overflow.length > 0 ? {
            priority: 'fix',
            title: `${page.name} is wider than the ${overflow.join(' and ')} screen`,
            detail: 'Some visitors may have to scroll sideways or miss content at the edge. Check wide images, text, and sections in the editor at those sizes.',
            pages: [{ name: page.name, href: `/admin/pages/${encodeURIComponent(page.key)}` }],
          } : null;
          return { finding, unmeasured: missed.length ? `${page.name} (${missed.join(' and ')})` : null };
        }));
        if (signal.aborted) return;
        setLayout((current) => ({
          findings: [...current.findings, ...batch.flatMap((item) => item.finding ? [item.finding] : [])],
          unmeasured: [...current.unmeasured, ...batch.flatMap((item) => item.unmeasured ? [item.unmeasured] : [])],
          completed: current.completed + batch.length,
        }));
      }
      if (!signal.aborted) {
        setCheckedAt(Date.now());
        setNow(Date.now());
      }
    }
    void scan();
    return () => controller.abort();
  }, [pages, run]);

  // "Checked 2 minutes ago" moves on by itself while the page stays open.
  useEffect(() => {
    if (checkedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [checkedAt]);

  const checkAgain = () => {
    setRun((n) => n + 1);
    router.refresh();
  };

  const all = [...layout.findings, ...findings];
  const fixes = all.filter((issue) => issue.priority === 'fix');
  const reviews = all.filter((issue) => issue.priority === 'review');
  const incomplete = unavailable.length > 0 || layout.unmeasured.length > 0;
  const scanned = checkedAt !== null && layout.completed === pages.length;
  const renderFindings: RenderReviewFindings = (suggestionFor) => (
    <>
      <Findings ai={ai} heading="To fix" entries={fixes} suggestionFor={suggestionFor} />
      <Findings ai={ai} heading="To look over" entries={reviews} suggestionFor={suggestionFor} />
    </>
  );
  return (
    <>
      {/* Problems are counted, not pages. */}
      <section className={ui.section} aria-label="Summary">
        <h2 className={ui.sectionTitle}>{scanned ? fixCountLine(fixes.length) : `${fixes.length} to fix so far`}</h2>
        {scanned && reviews.length > 0 && <p className={ui.sectionHelp}>{reviewCountLine(reviews.length)}</p>}
        <p role="status" className={ui.help}>
          {scanned
            ? layout.unmeasured.length ? 'Phone and desktop layouts could not all be measured.' : 'Phone and desktop layouts were measured.'
            : `Checking phone and desktop layouts for ${pages.length} pages. ${layout.completed} of ${pages.length} done.`}
        </p>
        {pages.length > 0 && <p className={ui.help}>{checkedPagesLine(pages.map((page) => page.name))}</p>}
        <div className={ui.fieldActions}>
          <button type="button" className={ui.secondary} onClick={checkAgain} disabled={!scanned} data-check-again="">
            <ArrowClockwise size={14} aria-hidden="true" /> Check again
          </button>
          <span className={ui.help} data-checked-at="">{scanned && checkedAt !== null ? checkedAgoLine(checkedAt, now) : 'Checking…'}</span>
        </div>
      </section>
      {scanned && !pages.length && !incomplete && (
        <section className={ui.section} aria-label="Results">
          <h2 className={ui.sectionTitle}>There are no pages to check yet</h2>
        </section>
      )}
      {ai ? (
        <ReviewAi label="Draft fixes for all findings" targets={scanned ? all.map((item) => ({
          kind: 'guide', label: item.title, finding: `${item.title}. ${item.detail}`, findingId: findingId(item),
        })) : []} renderFindings={renderFindings} />
      ) : renderFindings(() => null)}
      {incomplete && (
        <section className={ui.section} aria-label="Incomplete checks">
          <h2 className={ui.sectionTitle}>Some checks couldn’t finish</h2>
          {unavailable.length > 0 && <p className={ui.help}>We couldn’t read {unavailable.join(', ')}.</p>}
          {layout.unmeasured.length > 0 && <p className={ui.help}>We couldn’t measure the layout on {layout.unmeasured.join(', ')}.</p>}
          <p className={ui.help}>Use Check again to try once more.</p>
        </section>
      )}
    </>
  );
}
