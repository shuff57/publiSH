// The day-before reminder for a class date (lib/class-reminders.ts). Relative imports only: the
// Worker's daily job sends it, outside Next.js.
import { wrapHtml, escapeHtml, type EmailContent, textFooter } from './_layout';
import { formatDay, formatSpan } from '../../zoned-time';

export interface ClassReminderInput {
  name: string;
  className: string;
  startsAt: string;
  endsAt: string;
  place: string;
  onlineUrl: string | null;
  seats: number;
  tz: string;
  siteName: string;
}

export function classReminder(i: ClassReminderInput): EmailContent {
  const when = `${formatDay(i.startsAt, i.tz)}, ${formatSpan(i.startsAt, i.endsAt, i.tz)}`;
  const subject = `Tomorrow: ${i.className}`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">Hi ${escapeHtml(i.name)}, see you soon at <strong>${escapeHtml(i.className)}</strong>: ${escapeHtml(when)} (${i.seats} ${i.seats === 1 ? 'place' : 'places'}).</p>
    ${i.onlineUrl ? `<p style="margin:0 0 16px 0; font-size:14px;">Join online: <a href="${escapeHtml(i.onlineUrl)}">${escapeHtml(i.onlineUrl)}</a></p>` : i.place ? `<p style="margin:0 0 16px 0; font-size:14px;">Where: ${escapeHtml(i.place)}</p>` : ''}
    <p style="margin:16px 0 0 0; font-size:12px; color:#666;">Can&rsquo;t make it? Your booking page (the link in your confirmation email) has a Cancel button.</p>
    `,
    subject
  );
  const text = [
    `Hi ${i.name}, see you soon at ${i.className}: ${when} (${i.seats} ${i.seats === 1 ? 'place' : 'places'}).`,
    ...(i.onlineUrl ? [`Join online: ${i.onlineUrl}`] : i.place ? [`Where: ${i.place}`] : []),
    '',
    "Can't make it? Your booking page (the link in your confirmation email) has a Cancel button.",
  ].join('\n');
  return { subject, html, text: text + textFooter() };
}
