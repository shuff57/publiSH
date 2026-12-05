// Video links the page builder's Video section can play: YouTube and Vimeo. Nothing is loaded from
// them until the visitor presses play (components/site-sections/VideoPlayer.tsx); then the player
// comes from youtube-nocookie.com or Vimeo with "do not track" on. The CSP's frame-src allows exactly
// these two players (lib/security-headers.ts).

export type VideoRef =
  | { provider: 'youtube'; id: string; start: number }
  | { provider: 'vimeo'; id: string; hash: string; start: number };

export const VIDEO_FRAME_HOSTS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'];

const YT_ID = /^[\w-]{11}$/;

/** "90", "1m30s", "1h2m3s" → seconds. */
function seconds(t: string | null): number {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return Number(t);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  return m && t ? (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) : 0;
}

/** Reads a YouTube or Vimeo link as copied from the site or its Share button; null for anything else. */
export function parseVideo(raw: string): VideoRef | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const start = Math.min(seconds(u.searchParams.get('t') ?? u.searchParams.get('start')), 86_400);

  if (host === 'youtu.be') {
    return parts[0] && YT_ID.test(parts[0]) ? { provider: 'youtube', id: parts[0], start } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const id = parts[0] === 'watch' || parts.length === 0 ? u.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? parts[1] : null;
    return id && YT_ID.test(id) ? { provider: 'youtube', id, start } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    // vimeo.com/123, vimeo.com/123/abcdef (unlisted), vimeo.com/channels/x/123, player.vimeo.com/video/123?h=abcdef
    const idAt = parts.findIndex((p) => /^\d{5,12}$/.test(p));
    if (idAt < 0) return null;
    const next = parts[idAt + 1];
    const hash = u.searchParams.get('h') ?? (next && /^[\da-f]{6,20}$/i.test(next) ? next : '');
    if (hash && !/^[\da-f]{6,20}$/i.test(hash)) return null;
    const hashStart = /^#t=/.test(u.hash) ? seconds(u.hash.slice(3)) : 0;
    return { provider: 'vimeo', id: parts[idAt], hash, start: start || hashStart };
  }
  return null;
}

/** The player's address, loaded only after the visitor presses play (so it starts at once). */
export function embedUrl(v: VideoRef): string {
  if (v.provider === 'youtube') {
    const q = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1' });
    if (v.start) q.set('start', String(v.start));
    return `https://www.youtube-nocookie.com/embed/${v.id}?${q}`;
  }
  const q = new URLSearchParams({ autoplay: '1', dnt: '1' });
  if (v.hash) q.set('h', v.hash);
  return `https://player.vimeo.com/video/${v.id}?${q}${v.start ? `#t=${v.start}s` : ''}`;
}

export const providerName = (v: VideoRef) => (v.provider === 'youtube' ? 'YouTube' : 'Vimeo');
