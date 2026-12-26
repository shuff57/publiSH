'use client';

// A card's answer status on publiSH's /admin: "Answering", or when the board's look at the site failed, how long ago
// it tried ("Couldn't check, 2 min ago") and a Check site again button that asks that one site again
// (app/api/publish/owner/reach). Without script the button is a plain form post: the board reloads and asks every site.
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Reach } from '@/lib/publish-owner-sites';

type ReachResult = { reach: Reach; checkedAt: string; help?: string };
const CardReach = createContext<{ initial: ReachResult; result: ReachResult; setResult: (result: ReachResult) => void } | null>(null);

export function ReachCard({ initial, children }: { initial: ReachResult; children: ReactNode }) {
  // A fresh board reading supersedes any retries (including late responses) from the previous reading.
  const [retry, setRetry] = useState<{ since: string; result: ReachResult } | null>(null);
  const result = retry?.since === initial.checkedAt ? retry.result : initial;
  const setResult = (next: ReachResult) => setRetry({ since: initial.checkedAt, result: next });
  return <CardReach.Provider value={{ initial, result, setResult }}>{children}</CardReach.Provider>;
}

/** Only the card that was checked again gets advice, directly below its address and status. */
export function ReachHelp({ className }: { className?: string }) {
  const { result } = useContext(CardReach)!;
  return <p role="status" className={className} data-part="reach-help">{result.help}</p>;
}

export function ReachDetail({ lines }: { lines: Record<Reach, string> }) {
  const { result } = useContext(CardReach)!;
  return <dd data-part="checked">{lines[result.reach]}</dd>;
}

export const REACH_LABEL: Record<Reach, string> = { up: 'Answering', down: 'Not answering', unknown: 'Couldn’t check', skipped: 'Not checked' };
/** Why a check can fail, said on hover: the board can't tell a slow site from a platform hiccup. */
export const REACH_WHY: Record<Reach, string> = {
  up: 'The site answered the board’s last look at its home page.',
  down: 'The site answered the board’s last look with a server error.',
  unknown: 'The site didn’t answer the board’s last look at its home page within 2.5 seconds. It may be slow or down, or the check itself may have failed.',
  skipped: 'This site is outside the configured test scope.',
};

const RETRY_HELP: Record<Reach, string | undefined> = {
  up: undefined,
  unknown: 'The board still couldn’t confirm a response. Open the site address above. If it loads, try this check later. If it doesn’t, check the latest deployment.',
  down: 'The site returned a server error. Open the site address above to confirm. If the error persists, check the latest deployment and its logs.',
  skipped: 'This site is outside the configured test scope.',
};
const BOARD_ERROR = 'The board couldn’t finish the check. Check your connection and reload the board.';

/** "just now", "a minute ago", "2 min ago", "3 h ago", "2 days ago": short, for a status beside the stage pill. */
export function agoShort(iso: string, nowMs: number): string {
  const mins = Math.floor((nowMs - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  if (mins === 1) return 'a minute ago';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'a day ago' : `${days} days ago`;
}

// The clock in 20-second steps: the server's render and the first browser render agree (getServerSnapshot), then it moves.
const STEP = 20_000;
const subscribe = (tick: () => void) => {
  const id = window.setInterval(tick, STEP);
  return () => window.clearInterval(id);
};

export default function ReachStatus({ site, className, labelClass, buttonClass }: { site: string; className?: string; labelClass?: string; buttonClass?: string }) {
  const { initial, result: { reach, checkedAt }, setResult } = useContext(CardReach)!;
  const [busy, setBusy] = useState(false);
  const serverStep = Math.floor(new Date(initial.checkedAt).getTime() / STEP);
  const step = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / STEP), () => serverStep);
  // Between steps the time can only move forward from when it was checked.
  const nowMs = Math.max(step * STEP, new Date(checkedAt).getTime());
  async function again(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/publish/owner/reach', { method: 'POST', headers: { accept: 'application/json' }, body: new FormData(e.currentTarget) });
      const body = await res.json().catch(() => null) as ReachResult | null;
      if (res.ok && body && (body.reach === 'up' || body.reach === 'down' || body.reach === 'unknown' || body.reach === 'skipped')) {
        const time = Number.isFinite(Date.parse(body.checkedAt)) ? body.checkedAt : new Date().toISOString();
        setResult({ reach: body.reach, checkedAt: time, help: RETRY_HELP[body.reach] });
      } else {
        const help = res.status === 401 ? 'Reload the board and sign in again to check this site.'
          : res.status === 404 ? 'The board couldn’t find this site. Reload the board to get the latest list.'
          : BOARD_ERROR;
        setResult({ reach: 'unknown', checkedAt: new Date().toISOString(), help });
      }
    } catch {
      setResult({ reach: 'unknown', checkedAt: new Date().toISOString(), help: BOARD_ERROR });
    } finally {
      setBusy(false);
    }
  }
  const failed = reach !== 'up';
  return (
    <span className={className} data-part="reach-status">
      <span className={labelClass} data-reach={busy ? undefined : reach} title={busy ? undefined : REACH_WHY[reach]} aria-live="polite">
        {busy ? 'Checking…' : failed && reach !== 'skipped' ? `${REACH_LABEL[reach]}, ${agoShort(checkedAt, nowMs)}` : REACH_LABEL[reach]}
      </span>
      {failed && reach !== 'skipped' && (
        <form method="post" action="/api/publish/owner/reach" onSubmit={again}>
          <input type="hidden" name="site" value={site} />
          <button type="submit" className={buttonClass} disabled={busy} aria-busy={busy || undefined}>Check site again</button>
        </form>
      )}
    </span>
  );
}
