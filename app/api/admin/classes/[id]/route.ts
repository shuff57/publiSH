import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { hasStripeKeys } from '@/lib/stripe';
import { archiveClass, classImage, saveClass, type ClassInput } from '@/lib/classes';
import { classesPolicy } from '@/lib/classes-policy';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// PUT /api/admin/classes/<id>: changes a class. DELETE: takes it off the site, once nobody is booked
// on a date still to come (cancel those dates first, which tells the people booked).
export async function PUT(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const r = await saveClass(getD1(), json.body as ClassInput, { id, isImage: classImage, canPayOnline: hasStripeKeys() });
  if (!r.ok) return NextResponse.json({ success: false, error: r.error, field: r.field }, { status: 400 });
  await classesPolicy(getD1(), true);
  return ok(r);
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('Not found', 404);
  const db = getD1();
  const busy = await db
    .prepare(
      `SELECT 1 AS x FROM bookings b LEFT JOIN class_dates d ON d.id = b.date_id
        WHERE b.class_id = ? AND b.status = 'booked'
          AND (d.starts_at > datetime('now') OR (b.date_id IS NULL AND EXISTS (SELECT 1 FROM class_dates c WHERE c.class_id = b.class_id AND c.cancelled_at IS NULL AND c.ends_at > datetime('now')))) LIMIT 1`
    )
    .bind(id)
    .first();
  if (busy) return fail('People are booked on days still to come. Cancel those days first. We will email the people for you.');
  if (!(await archiveClass(db, id))) return fail('Not found', 404);
  await classesPolicy(db, true);
  return ok({ archived: true });
}
