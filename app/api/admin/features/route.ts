import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { auth } from '@/lib/auth/config';
import { publishLoginEnv } from '@/lib/publish-login';
import { tellPublishSelling } from '@/lib/selling-client';
import { setClasses, setSelling } from '@/lib/site-features';

// PUT /api/admin/features: what the site owner switches on or off (lib/site-features.ts), one at a time.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body ?? {}) as { classes?: unknown; selling?: unknown; version?: unknown };
  if (typeof body.selling === 'boolean' && body.classes === undefined) {
    const by = (await auth())?.user?.email?.trim().toLowerCase();
    if (!by) return fail('Sign in with your email address to change this.', 409);
    const change = { on: body.selling, by, version: typeof body.version === 'string' ? body.version : '' };
    const result = await setSelling(getD1(), change, (c) => tellPublishSelling(c, publishLoginEnv().PUBLISH_HANDOFF_SECRET));
    return result.ok ? ok({ selling: result.selling }) : fail(result.error, 409);
  }
  if (typeof body.classes !== 'boolean' || body.selling !== undefined) return fail('Say what to switch on or off.');
  const result = await setClasses(getD1(), body.classes);
  return result.ok ? ok({ classes: result.classes }) : fail(result.error, 409);
}
