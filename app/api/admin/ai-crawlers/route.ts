import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getAiCrawlerSetting, resetAiCrawlerCache, saveAiCrawlerSetting, validateAiCrawlerSetting } from '@/lib/ai-crawler-setting';
import { site } from '@/lib/site';

// AI training crawlers (Admin → Settings, lib/ai-crawler-setting.ts): kept away or not. On by default. publiSH's own
// site has no such switch: its makers pages always keep them away (lib/showcase.ts).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetAiCrawlerCache();
  return ok(await getAiCrawlerSetting(getD1()));
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (site().showcase) return fail('This setting is for hosted sites.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateAiCrawlerSetting(json.body);
  if (!v.ok) return fail(v.error);
  await saveAiCrawlerSetting(getD1(), v.value);
  return ok(v.value);
}
