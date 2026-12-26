'use client';

// Admin → Pieces → Import from Etsy (lib/etsy-hosted.ts). The file is read here in the browser with the same reader
// the server trusts (lib/etsy-import.ts), so the owner sees what will come in before anything is saved. Then the
// listings go up 10 at a time as hidden drafts, and each new piece's photos are copied from Etsy one piece per
// request, so a big shop never runs into one request's limits. Closing the tab midway loses nothing: running the
// same file again skips what is already here and finishes the photos.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MAX_FILE_BYTES, previewNames, readEtsyListings, WHERE_TO_GET, type EtsyListing } from '@/lib/etsy-import';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

const BATCH = 10;

type Stage =
  | { at: 'pick'; error?: string }
  | { at: 'preview'; listings: EtsyListing[]; skipped: { title: string; why: string }[]; fileName: string }
  | { at: 'running'; done: number; total: number; photos: number; photoTotal: number }
  | { at: 'done'; line: string; details: string[] };

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
  if (!res.ok || !json?.success) throw new Error(json?.error || 'That didn’t go through. Try again.');
  return json.data as T;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "no price" for one reason, else "2 no price, 1 already here". */
function why(counts: Map<string, number>): string {
  return counts.size === 1 ? [...counts.keys()][0] : [...counts].map(([w, n]) => `${n} ${w}`).join(', ');
}

export default function EtsyImport() {
  const [stage, setStage] = useState<Stage>({ at: 'pick' });
  // Each step replaces the last, so the keyboard goes to the new step's heading instead of being left on nothing.
  const headRef = useRef<HTMLHeadingElement>(null);
  const firstStage = useRef(true);
  useEffect(() => {
    if (firstStage.current) {
      firstStage.current = false;
      return;
    }
    headRef.current?.focus();
  }, [stage.at]);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return setStage({ at: 'pick', error: `That file is over 5 MB, which is bigger than any listings download should be. ${WHERE_TO_GET}` });
    const read = readEtsyListings(await file.text(), file.size);
    if (!read.ok) return setStage({ at: 'pick', error: read.error });
    if (!read.listings.length) return setStage({ at: 'pick', error: `That file has no listings with a price. ${WHERE_TO_GET}` });
    setStage({ at: 'preview', listings: read.listings, skipped: read.skipped, fileName: file.name });
  }

  async function run(listings: EtsyListing[], skippedEarly: { why: string }[]) {
    const skipped = new Map<string, number>();
    for (const s of skippedEarly) skipped.set(s.why, (skipped.get(s.why) ?? 0) + 1);
    let created = 0;
    let here = 0;
    const photoJobs: { id: number; urls: string[] }[] = [];
    const failedPhotos = new Map<string, number>();
    let photosCopied = 0;
    setStage({ at: 'running', done: 0, total: listings.length, photos: 0, photoTotal: 0 });
    try {
      for (let i = 0; i < listings.length; i += BATCH) {
        const batch = listings.slice(i, i + BATCH);
        const { outcomes } = await post<{ outcomes: { key: string; status: string; id?: number; needsPhotos?: boolean; why?: string }[] }>('/api/admin/pieces/etsy', {
          listings: batch.map(({ title, story, price, quantity, material, sku, images }) => ({ title, story, price, quantity, material, sku, images })),
        });
        outcomes.forEach((o, j) => {
          if (o.status === 'created') created++;
          else if (o.status === 'exists') here++;
          else skipped.set(o.why ?? 'not readable', (skipped.get(o.why ?? 'not readable') ?? 0) + 1);
          const urls = batch[j]?.images ?? [];
          if (o.id && o.needsPhotos && urls.length) photoJobs.push({ id: o.id, urls });
        });
        setStage({ at: 'running', done: Math.min(i + BATCH, listings.length), total: listings.length, photos: 0, photoTotal: photoJobs.length });
      }
      // Photos: one piece per request, three requests at a time.
      let next = 0;
      let finished = 0;
      const worker = async () => {
        while (next < photoJobs.length) {
          const job = photoJobs[next++];
          try {
            const r = await post<{ copied: number; failed: string[] }>('/api/admin/pieces/etsy/photos', job);
            photosCopied += r.copied;
            for (const f of r.failed) failedPhotos.set(f, (failedPhotos.get(f) ?? 0) + 1);
          } catch {
            failedPhotos.set('didn’t go through', (failedPhotos.get('didn’t go through') ?? 0) + 1);
          }
          finished++;
          setStage({ at: 'running', done: listings.length, total: listings.length, photos: finished, photoTotal: photoJobs.length });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } catch (err) {
      const line = `${plural(created, 'piece')} imported as drafts before it stopped: ${err instanceof Error ? err.message : 'something went wrong'}`;
      return setStage({ at: 'done', line, details: ['Choose the same file again to carry on. What is already here is skipped.'] });
    }
    if (here) skipped.set('already here', here);
    const skippedTotal = [...skipped.values()].reduce((a, b) => a + b, 0);
    const line = `${plural(created, 'piece')} imported as drafts.${skippedTotal ? ` ${skippedTotal} skipped: ${why(skipped)}.` : ''}`;
    const details = photoJobs.length ? [`${plural(photosCopied, 'photo')} copied from Etsy.`] : [];
    const failedTotal = [...failedPhotos.values()].reduce((a, b) => a + b, 0);
    if (failedTotal) details.push(`${plural(failedTotal, 'photo')} not copied (${why(failedPhotos)}). Choose the same file again to try those once more.`);
    setStage({ at: 'done', line, details });
  }

  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 720 }}>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Import from Etsy</h1>
          <p className={ui.sub}>Bring your Etsy listings in as hidden drafts. Nothing shows in your shop until you publish each one.</p>
        </div>
      </div>

      {stage.at === 'pick' && (
        <section className={ui.section}>
          <h2 className={ui.sectionTitle} ref={headRef} tabIndex={-1}>1. Download your listings from Etsy</h2>
          <p className={ui.help}>{WHERE_TO_GET} The file is called EtsyListingsDownload.csv. Only listings that are for sale now are in it.</p>
          <h2 className={ui.sectionTitle}>2. Choose that file</h2>
          <label className={ui.field}>
            <span className={ui.label}>Etsy listings file (.csv)</span>
            <input
              className={ui.input}
              type="file"
              accept=".csv,text/csv"
              aria-invalid={stage.error ? true : undefined}
              aria-describedby={stage.error ? 'etsy-file-error' : undefined}
              onChange={(e) => pick(e.currentTarget.files?.[0])}
            />
          </label>
          {stage.error && <p id="etsy-file-error" role="alert" className={ui.help} style={{ color: 'var(--form-error-text)' }}>{stage.error}</p>}
          <p className={ui.help}>Photos are copied from Etsy to your own site, so they stay when the listing goes. Importing the same file again never makes doubles.</p>
        </section>
      )}

      {stage.at === 'preview' && (
        <section className={ui.section}>
          <h2 className={ui.sectionTitle} ref={headRef} tabIndex={-1}>{plural(stage.listings.length, 'listing')} ready to import</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {previewNames(stage.listings).map((n, i) => <li key={i}>{n}</li>)}
            {stage.listings.length > 5 && <li className={ui.help}>and {plural(stage.listings.length - 5, 'more')}</li>}
          </ul>
          {stage.skipped.length > 0 && <p className={ui.help}>{plural(stage.skipped.length, 'listing')} will be skipped: {why(new Map(stage.skipped.reduce((m, s) => m.set(s.why, (m.get(s.why) ?? 0) + 1), new Map<string, number>())))}.</p>}
          <p className={ui.help}>Each comes in as a hidden draft with its title, description, price, materials and stock. Variations are left out; add them on the piece after.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className={ui.primary} onClick={() => run(stage.listings, stage.skipped)}>Import {plural(stage.listings.length, 'listing')}</button>
            <button type="button" className={ui.secondary} onClick={() => setStage({ at: 'pick' })}>Choose another file</button>
          </div>
        </section>
      )}

      {stage.at === 'running' && (
        <section className={ui.section} aria-live="polite">
          <h2 id="etsy-progress-title" className={ui.sectionTitle} ref={headRef} tabIndex={-1}>Importing…</h2>
          <progress aria-labelledby="etsy-progress-title" max={stage.total + stage.photoTotal || 1} value={stage.done + stage.photos} style={{ width: '100%' }} />
          <p className={ui.help}>
            {stage.done < stage.total
              ? `${plural(stage.done, 'listing')} of ${stage.total.toLocaleString('en-US')} read.`
              : `Copying photos: ${stage.photos} of ${plural(stage.photoTotal, 'piece')}.`}{' '}
            Keep this page open until it says done.
          </p>
        </section>
      )}

      {stage.at === 'done' && (
        <section className={ui.section} role="status">
          <h2 className={ui.sectionTitle} ref={headRef} tabIndex={-1}>Done</h2>
          <p style={{ margin: 0 }}>{stage.line}</p>
          {stage.details.map((d, i) => <p key={i} className={ui.help}>{d}</p>)}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link href="/admin/pieces" className={ui.primary}>Review the drafts</Link>
            <button type="button" className={ui.secondary} onClick={() => setStage({ at: 'pick' })}>Import another file</button>
          </div>
        </section>
      )}
    </div>
  );
}
