import { indexNowKey } from '@/lib/indexnow';

// GET /indexnow.txt: the site's IndexNow key, which proves its pings to Bing are its own (lib/indexnow.ts).
export function GET() {
  return new Response(indexNowKey(), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}
