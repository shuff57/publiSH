// The small pages behind the email-list links (confirm, leave): plain HTML, never cached or indexed.
export function linkPage(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;line-height:1.5">${body}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

/** A link's token as it may appear in the page (letters, digits and dashes only). */
export const safeToken = (req: Request) => (new URL(req.url).searchParams.get('token') ?? '').replace(/[^A-Za-z0-9-]/g, '');

/** A page with one button that POSTs the token back, so a mail scanner opening the link does nothing. */
export function buttonPage(title: string, text: string, action: string, label: string, token: string) {
  return linkPage(
    title,
    `<h1 style="font-size:20px">${title}</h1><p>${text}</p>
     <form method="post" action="${action}"><input type="hidden" name="token" value="${token}"><button type="submit" style="padding:12px 24px;background:#1a1a1a;color:#fff;border:0;cursor:pointer">${label}</button></form>`
  );
}

export async function postedToken(req: Request): Promise<string> {
  try {
    return String((await req.formData()).get('token') ?? '');
  } catch {
    return '';
  }
}
