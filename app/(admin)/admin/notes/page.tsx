import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import NotesBoard, { type NotesCard } from '@/components/owner/NotesBoard';
import { currentOwner } from '@/lib/publish-owner';
import { boardRows } from '@/lib/publish-owner-sites';
import { readLedger } from '@/lib/trials';
import { fetchSiteNotes, NOTES_WHY } from '@/lib/notes-client';
import { handoffSecret } from '@/lib/auth/handoff';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { resolveSiteKey } from '@/lib/sites';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Notes', robots: { index: false, follow: false } };

// publiSH's own Notes tab (lib/preview-notes.ts): the owner only. Each preview's notes come from its own site
// over a signed request (lib/notes-client.ts); a site that can't be asked says why on its card. Only sites
// the board has as previews are asked; the site itself refuses if it isn't one by its own record.
export default async function NotesPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) notFound();
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const q = (await searchParams) ?? {};
  const db = getD1();
  const [rows, ledger] = await Promise.all([boardRows(db), readLedger(db)]);
  const master = handoffSecret();
  const scope = siteContactScope(publishLoginEnv());
  const previews = rows.filter((r, i) => !r.staging && resolveSiteKey(r.key) !== '4u3d' && rows.findIndex((x) => x.key === r.key) === i && ledger.get(r.key)?.status === 'preview' && (!scope.active || scope.base(r.key, r.url) !== null));
  const cards: NotesCard[] = await Promise.all(
    previews.map(async (r) => {
      const base = scope.base(r.key, r.url);
      if (!base) return { key: r.key, name: ledger.get(r.key)?.client || r.name, url: r.url.replace(/\/$/, ''), notes: { ok: false as const, why: 'Notes not checked: this site is outside the configured test scope.' } };
      const got = await fetchSiteNotes(base, r.key, master);
      return {
        key: r.key,
        name: ledger.get(r.key)?.client || r.name,
        url: (scope.active ? base : r.url).replace(/\/$/, ''),
        notes: got.ok ? got : { ok: false as const, why: NOTES_WHY[got.why] },
      };
    })
  );
  const err = typeof q.error === 'string' && Object.hasOwn(NOTES_WHY, q.error) ? NOTES_WHY[q.error as keyof typeof NOTES_WHY] : typeof q.error === 'string' ? 'That couldn’t be saved just now, and nothing changed. Try again.' : null;
  return (
    <>
    {scope.active && <p role="status">Test scope is on. Only configured test sites are shown.</p>}
    <NotesBoard
      owner={owner}
      cards={cards}
      saved={typeof q.site === 'string' ? q.site : undefined}
      did={typeof q.did === 'string' ? q.did.slice(0, 16) : undefined}
      error={err}
      notesOff={!master}
    />
    </>
  );
}
