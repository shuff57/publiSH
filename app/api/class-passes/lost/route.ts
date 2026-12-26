import { getD1 } from '@/lib/db';
import { checkRateLimit, limitByIp } from '@/lib/rate-limit';
import { readCapped } from '@/lib/body-size';
import { later } from '@/lib/later';
import { mailboxKey, normEmail } from '@/lib/norm-email';
import { deliverPass, passesHeld, passesUsable } from '@/lib/class-passes';
import { passBase, sendPassMail } from '@/lib/class-pass-send';

export const dynamic = 'force-dynamic';

/** At most this many passes are sent again per request (a holder rarely has more). */
const MAX_PASSES = 5;

// POST /api/class-passes/lost  form: email. "I lost my pass code": every active pass on that email gets a new code and a
// new link, sent to that email (lib/class-passes.ts deliverPass, reissue); the old ones stop working. The answer is the
// same whether or not a pass exists, and the sending happens after it is given, so neither the words nor the time it
// takes tell anyone what's there. Limited per address and per mailbox asked about.
export async function POST(req: Request) {
  const limited = await limitByIp(req, 'passLost', 'plain');
  if (limited) return limited;
  if (!(await passesUsable(getD1())) && !(await passesHeld(getD1()))) return new Response('Not found', { status: 404 });
  const done = new Response(null, { status: 303, headers: { Location: '/classes/passes/lost?sent=1', 'cache-control': 'private, no-store' } });
  const body = await readCapped(req, 2048);
  if (!body.ok) return done;
  const email = normEmail(new URLSearchParams(body.text).get('email') ?? '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return done;
  const db = getD1();
  const mailbox = mailboxKey(email);
  if (!(await checkRateLimit(db, 'passLostMailbox', mailbox)).allowed) return done;
  const base = passBase();
  if (!base) return done;
  later(
    (async () => {
      const rows =
        (
          await db
            .prepare(`SELECT id FROM class_passes WHERE mailbox_key = ? AND status = 'active' ORDER BY id DESC LIMIT ?`)
            .bind(mailbox, MAX_PASSES)
            .all<{ id: number }>()
        ).results ?? [];
      for (const r of rows) await deliverPass(db, r.id, sendPassMail, { base, reissue: true });
    })()
  );
  return done;
}
