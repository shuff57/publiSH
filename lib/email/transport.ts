// Sending email through Cloudflare Email Sending (the `send_email` binding named EMAIL in
// wrangler.toml), the same path the other Left Hand Dev sites use (see lhd-contact). The domain
// lefthanddev.com is onboarded there, so mail passes SPF (cf-bounce.lefthanddev.com) and the
// domain's DMARC p=reject policy, and lands in the inbox.
//
// Without the binding (next dev, tests) the email is printed to the console and logged as sent.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import type { EmailKind } from '@/lib/types';
import { site } from '@/lib/site';

/** Receipts, shipping and pickup notices, and the maker's order alerts. */
export function ordersFrom(): { email: string; name: string } {
  return { ...site().emailFrom };
}

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  kind: EmailKind;
  orderId?: number | null;
  replyTo?: string | null;
}

export interface SendEmailResult {
  success: boolean;
  error: string | null;
  messageId?: string;
}

/** The structured form of Cloudflare's Email Sending binding. */
interface EmailBinding {
  send(message: {
    from: { email: string; name?: string };
    to: string | string[];
    /** A plain address. An { email } object without a name is rejected by the binding. */
    replyTo?: string | { email: string; name: string };
    subject: string;
    text?: string;
    html?: string;
  }): Promise<{ messageId?: string } | void>;
}

function binding(): EmailBinding | null {
  try {
    return ((getCloudflareContext().env as unknown as { EMAIL?: EmailBinding }).EMAIL) ?? null;
  } catch {
    return null;
  }
}

async function logEmail(kind: EmailKind, to: string, orderId: number | null | undefined, success: boolean, error: string | null) {
  try {
    await getD1()
      .prepare('INSERT INTO email_log (kind, to_email, order_id, success, error) VALUES (?, ?, ?, ?, ?)')
      .bind(kind, to, orderId ?? null, success ? 1 : 0, error)
      .run();
  } catch (err) {
    console.error('[email] failed to write email_log row', err);
  }
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const email = binding();

  if (!email || process.env.NODE_ENV === 'development') {
    const line = '-'.repeat(72);
    console.log(`\n${line}\n[email:${input.kind}] (local: not sent)\nFrom:    ${ordersFrom().name} <${ordersFrom().email}>\nTo:      ${input.to}\nReply-To: ${input.replyTo ?? '-'}\nSubject: ${input.subject}\n${line}\n${input.text}\n${line}\n`);
    await logEmail(input.kind, input.to, input.orderId, true, 'dev-console-only');
    return { success: true, error: null };
  }

  try {
    const res = await email.send({
      from: ordersFrom(),
      to: input.to,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      subject: input.subject,
      html: input.html,
      text: input.text,
    });
    await logEmail(input.kind, input.to, input.orderId, true, null);
    return { success: true, error: null, messageId: (res && 'messageId' in res ? res.messageId : undefined) ?? undefined };
  } catch (err) {
    // Log the failure class, not the recipient's details (they are already in email_log).
    const error = err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 500) : String(err);
    console.error('[email] send failed', input.kind, error);
    await logEmail(input.kind, input.to, input.orderId, false, error);
    return { success: false, error };
  }
}
