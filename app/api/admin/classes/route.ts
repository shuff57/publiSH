import { getD1 } from '@/lib/db';
import { NextResponse } from 'next/server';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { hasStripeKeys } from '@/lib/stripe';
import { site, siteTimeZone } from '@/lib/site';
import { classImage, createClass, type ClassInput } from '@/lib/classes';
import { plainDay, plainHours } from '@/lib/class-words';
import { classesPolicy } from '@/lib/classes-policy';

export const dynamic = 'force-dynamic';

// POST /api/admin/classes  body: class fields and `dates` [{ start, end, onlineUrl? }] on the site's clock. Makes a class
// or course with its days, all or nothing. A refusal names the box it is about (`field`, and `index` for a day).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Classes are not switched on for this site.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const tz = siteTimeZone();
  const r = await createClass(getD1(), (json.body ?? {}) as ClassInput & { dates?: unknown }, { isImage: classImage, canPayOnline: hasStripeKeys(), tz });
  if (!r.ok) return NextResponse.json({ success: false, error: r.error, field: r.field, index: r.index }, { status: 400 });
  await classesPolicy(getD1(), true);
  return ok({ id: r.id, slug: r.slug, days: r.dates.map((d) => `${plainDay(d.startsAt, tz)}, ${plainHours(d.startsAt, d.endsAt, tz)}`) });
}
