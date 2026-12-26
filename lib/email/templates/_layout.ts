import { LEGAL } from '../../legal';
import { site } from '../../site';

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

/**
 * Wraps body HTML in a minimal transactional email shell.
 * Inline styles only — email clients are picky about <style>.
 */
/** Brand colors for email (light body for legibility in every mail app; dark band carries the brand). */
export const EMAIL = {
  ink: '#1B1815',
  muted: '#6B645A',
  line: '#E7E1D6',
  paper: '#FBF9F5',
  page: '#F1EDE6',
  band: '#0D0C0B',
  cream: '#ECE6DA',
  bronze: '#A9744A',
  serif: "Georgia,'Times New Roman',serif",
  sans: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
};

/** A bronze button. */
export function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 26px;background:${EMAIL.bronze};color:#0D0C0B;text-decoration:none;font-family:${EMAIL.sans};font-size:11px;letter-spacing:0.16em;text-transform:uppercase;font-weight:700;">${escapeHtml(label)}</a>`;
}

/** Small uppercase label above a block. */
export function label(text: string): string {
  return `<p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.muted};">${escapeHtml(text)}</p>`;
}

/**
 * Wraps body HTML in the site's email shell. Inline styles only: mail clients ignore most <style>.
 */
export function wrapHtml(body: string, preheader: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(site().name)}</title>
</head>
<body style="margin:0;padding:0;background:${EMAIL.page};font-family:${EMAIL.sans};color:${EMAIL.ink};">
<div style="display:none;max-height:0;overflow:hidden;color:${EMAIL.page};">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${EMAIL.page};">
  <tr>
    <td align="center" style="padding:28px 12px;">
      <table role="presentation" width="580" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;width:100%;background:${EMAIL.paper};border:1px solid ${EMAIL.line};">
        <tr>
          <td style="padding:22px 32px;background:${EMAIL.band};">
            <span style="font-family:${EMAIL.serif};font-size:24px;letter-spacing:0.18em;color:${EMAIL.cream};">${escapeHtml(site().name)}</span>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 32px 28px 32px;font-size:15px;line-height:1.6;">
            ${body}
          </td>
        </tr>
        <tr>
          <td style="padding:18px 32px 24px 32px;border-top:1px solid ${EMAIL.line};font-size:11px;line-height:1.6;color:${EMAIL.muted};">
            ${escapeHtml(site().name)} &middot; ${escapeHtml(site().emailTagline)}<br>
            ${escapeHtml(LEGAL.businessName)}${hasMailingAddress() ? ` &middot; ${escapeHtml(LEGAL.mailingAddress)}` : ''} &middot; <a href="mailto:${escapeHtml(LEGAL.supportEmail)}" style="color:${EMAIL.muted};">${escapeHtml(LEGAL.supportEmail)}</a><br>
            <a href="${escapeHtml(LEGAL.siteUrl)}" style="color:${EMAIL.muted};">${escapeHtml(LEGAL.siteUrl.replace(/^https?:\/\//, ''))}</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// lib/legal.ts ships a bracketed placeholder until the owner supplies a postal address;
// never print the placeholder to customers. Campaigns are locked without one (lib/campaigns.ts).
export function hasMailingAddress(): boolean {
  return !LEGAL.mailingAddress.startsWith('[');
}

/** Plain-text twin of the HTML footer, appended to customer-facing text bodies. */
export function textFooter(): string {
  const who = hasMailingAddress() ? `${LEGAL.businessName} · ${LEGAL.mailingAddress}` : LEGAL.businessName;
  return `\n\n--\n${who}\n${LEGAL.supportEmail}\n${LEGAL.siteUrl}\n`;
}

export function returnsUrl(): string {
  return `${LEGAL.siteUrl}/returns`;
}

export function formatUSD(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
