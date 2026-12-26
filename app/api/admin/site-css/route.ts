import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { checkCustomCss } from '@/lib/custom-css';
import { getSiteCss, resetThemeCache, saveSiteCss } from '@/lib/site-theme';

// The site's custom CSS (Admin → Pages → Site style → Custom CSS, lib/custom-css.ts).
//   GET              { css }
//   PUT { css }      check and save it ('' removes it); it shows on the site's pages straight away
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetThemeCache();
  return ok({ css: await getSiteCss(getD1()) });
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = checkCustomCss((json.body as { css?: unknown } | null)?.css);
  if (!v.ok) return fail(v.error);
  await saveSiteCss(getD1(), v.value);
  return ok({ css: v.value });
}
