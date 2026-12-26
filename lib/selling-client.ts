// A site's side of the selling switch: tell publiSH, which records the agreement and moves the plan (lib/selling-auth.ts).
// Relative imports only: lib/site-features.ts is bundled into custom-worker.js outside Next.js.
import { usableMaster } from './handoff-secret';
import { signSellingRequest, SELLING_PATH } from './selling-auth';
import { site } from './site';

export type Told = { ok: true } | { ok: false; error: string };

const ASK = 'Ask Left Hand Dev to switch selling for this site.';

/** Nothing changes on the site unless publiSH answered that it recorded it. */
export async function tellPublishSelling(change: { on: boolean; by: string; version: string }, key = process.env.PUBLISH_HANDOFF_SECRET, fetcher: typeof fetch = fetch): Promise<Told> {
  if (!usableMaster(key) || !/^[a-f0-9]{64}$/.test(key)) return { ok: false, error: ASK };
  const body = JSON.stringify(change);
  try {
    const res = await fetcher(`https://publish.lefthanddev.com${SELLING_PATH}`, {
      method: 'POST', body, redirect: 'manual', cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(await signSellingRequest(key, site().key, body)) },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.status === 200 && json?.ok) return { ok: true };
    return { ok: false, error: json?.error || ASK };
  } catch {
    return { ok: false, error: 'publiSH didn’t answer, so nothing changed on this site. Try again.' };
  }
}
