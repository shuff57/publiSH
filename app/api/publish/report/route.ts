import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { buildReport, monthSpan } from '@/lib/monthly-report';
import { checkReportRequest, claimReportNonce, H, ownReportKey, signReportResponse } from '@/lib/signed-report';
import { buildTodo, todoSummary } from '@/lib/marketing-todo';
import { ALL_ADDONS } from '@/lib/marketing-todo-items';

// GET /api/publish/report?month=YYYY-MM, on a client site: last month's numbers for publiSH's monthly report
// email (lib/monthly-report.ts). Only for a request signed with this site's own key (lib/signed-report.ts);
// aggregate numbers only; the answer is signed too. Never on publiSH's own site. Nothing is logged.
// With them, the client's to-do for this month (lib/marketing-todo.ts): item ids, ticks and small counts, and
// whether the client switched the report email off. Read-only, like the numbers. Every add-on's item is listed (the
// site doesn't need its private flags to answer); publiSH keeps only the ones it has on for this client (forClient).
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

function key(): string | null {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return ownReportKey(cf, process.env as Record<string, unknown>);
}

export async function GET(req: Request) {
  if (site().showcase) return no(404, 'not_here');
  const secret = key();
  if (!secret) return no(404, 'not_set_up');
  const check = await checkReportRequest(req, secret, site().key);
  if (!check.ok) return no(check.why === 'bad_month' ? 400 : 401, check.why);
  // A month that has begun: the current one so far, or one before it.
  if (monthSpan(check.month).from > new Date().toISOString().slice(0, 10)) return no(400, 'bad_month');
  const db = getD1();
  const claim = await claimReportNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const [report, todo] = await Promise.all([buildReport(db, check.month), buildTodo(db, new Date(), ALL_ADDONS)]);
  const body = JSON.stringify({ ...report, todo: todoSummary(todo) });
  return new Response(body, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signReportResponse(secret, check.nonce, body) },
  });
}
