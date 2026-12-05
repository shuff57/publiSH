import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { DEFAULT_THEME, getSiteTheme, resetThemeCache, saveSiteTheme, validateTheme } from '@/lib/site-theme';

// The site's look (Admin → Pages → Site style).
//   GET                    the saved look (or the original one)
//   PUT { theme }          save a palette, accent, font pairing and button shape
//   PUT { reset: true }    back to the original look
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetThemeCache();
  return ok((await getSiteTheme(getD1())) ?? DEFAULT_THEME);
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body ?? {}) as { theme?: unknown; reset?: unknown };
  if (body.reset === true) {
    await saveSiteTheme(getD1(), null);
    return ok(DEFAULT_THEME);
  }
  const v = validateTheme(body.theme);
  if (!v.ok) return fail(v.error);
  await saveSiteTheme(getD1(), v.value);
  return ok(v.value);
}
