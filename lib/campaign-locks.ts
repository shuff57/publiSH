// Email campaigns: what keeps sending off, each with one plain line (Admin → Email shows them; the schedule route and the
// hourly run both refuse while any holds). Plain rules on facts the caller gathers, so the app (lib/campaigns.ts) and the
// Worker's scheduled run (lib/campaign-run.ts, relative imports only) apply exactly the same ones.

export type LockId = 'showcase' | 'preview' | 'sender' | 'key' | 'addon' | 'paused' | 'unchecked' | 'records' | 'address';
export interface Lock {
  id: LockId;
  line: string;
}

const NOT_SET_UP = 'Sending isn’t set up yet: we switch it on once your sending address is ready.';

export const LOCK_LINES: Record<LockId, string> = {
  showcase: 'publiSH’s own site has no email list.',
  preview: 'Sending starts when the site launches: a preview or a free trial can’t send to its list.',
  addon: 'Newsletters need the Email newsletters add-on.',
  // The board's ledger says the site isn't open (paused, taken down, a lapsed customer): signed flags mailClosed.
  paused: 'Your site is paused, so sending is paused too. It starts again when your site is back.',
  // The board couldn't check the site's sending just now (signed flags: mailUnchecked): neither the pause nor the records.
  unchecked: 'We couldn’t check your sending just now. We’ll try again within the hour.',
  // The client domain's sending records (SPF, DKIM, DMARC, MX for bounces) aren't all in DNS yet (lib/site-mail.ts).
  records: 'Sending starts once your domain’s email records check out. We’ll let you know.',
  address: 'Add your postal address in Policies → Your details first: the law needs it in every email.',
  // No sender configured: no sending account on the shared server for this site yet (MAIL_SEND_TOKEN and friends).
  sender: NOT_SET_UP,
  // No key for the suppression fingerprints (AUTH_SECRET): nobody who left or bounced could be recognised, so no sending.
  key: NOT_SET_UP,
};

export interface LockFacts {
  showcase: boolean;
  preview: boolean;
  sender: boolean;
  key: boolean;
  /** The "Email newsletters" add-on is for sale (ADD_ON_READY.newsletters) AND switched on for this client on the board. */
  addon: boolean;
  /** The board says the sending records are all in DNS for exactly the From address's domain (signed flags: mailReady). */
  records: boolean;
  /** The board says the site isn't open (signed flags: mailClosed). Then the records aren't checked, so not blamed. */
  paused?: boolean;
  /** The board couldn't check just now (signed flags: mailUnchecked). Then the records aren't blamed either. */
  unchecked?: boolean;
  address: boolean;
}

/** Every lock that applies. Empty: sending is allowed. */
export function locksFrom(f: LockFacts): Lock[] {
  const ids: LockId[] = [];
  if (f.showcase) ids.push('showcase');
  if (f.preview) ids.push('preview');
  if (!f.addon) ids.push('addon');
  if (f.paused) ids.push('paused');
  else if (f.unchecked) ids.push('unchecked');
  else if (!f.records) ids.push('records');
  if (!f.address) ids.push('address');
  if (!f.sender) ids.push('sender');
  if (!f.key) ids.push('key');
  return ids.map((id) => ({ id, line: LOCK_LINES[id] }));
}
