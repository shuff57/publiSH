import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { confirmPrivacyRequest } from '@/lib/privacy-confirmation';
import { dueDate } from '@/lib/privacy-requests';
import { sendPrivacyRequestAlert } from '@/lib/email/send';
import { LEGAL } from '@/lib/legal';
import { escapeHtml } from '@/lib/email/templates/_layout';

function page(body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Data request</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;line-height:1.5">${body}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

// The email link only shows a button. Confirming needs a POST, so a mail scanner that prefetches
// the link cannot confirm a request on the address owner's behalf.
// The page is static (no database access), so it is not rate limited: only the POST counts against
// the per-IP bucket, which keeps a shared school network from being locked out by page views.
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get('token') ?? '';
  const safe = token.replace(/[^A-Za-z0-9-]/g, '');
  return page(
    `<h1 style="font-size:20px">Confirm your data request</h1>
     <p>Confirm that you asked for this. We then log the request and answer it by hand, aiming within 45 days of the day you submitted the form.</p>
     <form method="post" action="/api/privacy/confirm"><input type="hidden" name="token" value="${safe}"><button type="submit" style="padding:12px 24px;background:#1a1a1a;color:#fff;border:0;cursor:pointer">Confirm request</button></form>`
  );
}

export async function POST(req: Request) {
  const limited = await limitByIp(req, 'privacyConfirm', 'plain');
  if (limited) return limited;

  let token = '';
  try {
    token = String((await req.formData()).get('token') ?? '');
  } catch {
    // fall through to the invalid page
  }

  let result;
  try {
    result = await confirmPrivacyRequest(getD1(), token);
  } catch (err) {
    console.error('[privacy-confirm] failed', err);
    return page(
      `<h1 style="font-size:20px">Something went wrong</h1>
       <p>We could not record your request. Please submit the form again or email ${escapeHtml(LEGAL.supportEmail)}.</p>`,
      500
    );
  }
  if (!result.ok) {
    return page(
      `<h1 style="font-size:20px">This link has expired or was already used</h1>
       <p>You can <a href="/privacy/request">submit the request again</a>.</p>`,
      400
    );
  }

  if (!result.duplicate) {
    try {
      await sendPrivacyRequestAlert({
        requestId: result.id,
        email: result.email,
        type: result.type,
        details: result.details,
        dueDate: dueDate(result.receivedAt),
      });
    } catch (err) {
      // The request is already logged and shows on /admin/privacy-requests; the alert is a courtesy.
      console.error('[privacy-confirm] admin alert failed', err);
    }
  }
  return page(
    `<h1 style="font-size:20px">Request received</h1>
     <p>${result.duplicate ? 'We already have an open request like this one from you.' : 'Thank you.'} We will carry it out by hand and aim to reply to this email address within 45 days of the day you submitted the form. Questions: ${escapeHtml(LEGAL.supportEmail)}.</p>
     <p><a href="/privacy">Privacy Policy</a></p>`
  );
}
