// The Map section: an open map of one place, from OpenFreeMap (open-source tiles from OpenStreetMap
// data, no key, no account). Visitors load nothing from it until they press "Show map"
// (components/site-sections/MapView.tsx); then the map pictures come from tiles.openfreemap.org,
// which the CSP allows (lib/security-headers.ts). In the editor, places are found with Photon, the
// open-source search over OpenStreetMap data (photon.komoot.io), one search per button press.

/** Where the pin is: "lat lng zoom", e.g. "39.7285 -121.8375 15". */
export interface Pin {
  lat: number;
  lng: number;
  zoom: number;
}

export const MAP_HOSTS = ['https://tiles.openfreemap.org'];
export const GEOCODER = 'https://photon.komoot.io';

/** OpenFreeMap's styles: a dark one for the dark palettes, a light one for the light palettes. */
export const MAP_STYLE = { dark: 'https://tiles.openfreemap.org/styles/dark', light: 'https://tiles.openfreemap.org/styles/positron' };

const PIN = /^(-?\d{1,2}(?:\.\d{1,12})?) (-?\d{1,3}(?:\.\d{1,12})?) (\d{1,2}(?:\.\d{1,2})?)$/;

export function parsePin(v: unknown): Pin | null {
  if (typeof v !== 'string') return null;
  const m = PIN.exec(v.trim());
  if (!m) return null;
  const [lat, lng, zoom] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (Math.abs(lat) > 85 || Math.abs(lng) > 180 || zoom < 1 || zoom > 19) return null;
  return { lat, lng, zoom };
}

export function formatPin(p: Pin): string {
  const r = (n: number, d: number) => String(Number(n.toFixed(d)));
  return `${r(p.lat, 6)} ${r(p.lng, 6)} ${r(Math.min(19, Math.max(1, p.zoom)), 1)}`;
}

/** The place on openstreetmap.org, for "Open the map". */
export function osmLink(p: Pin): string {
  const z = Math.round(p.zoom);
  return `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=${z}/${p.lat}/${p.lng}`;
}

export interface Place {
  name: string;
  pin: Pin;
}

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { name?: string; housenumber?: string; street?: string; city?: string; town?: string; village?: string; state?: string; country?: string; type?: string };
};

/** Looks a place up by its address or name (Photon, OpenStreetMap data). At most five results. */
export async function findPlace(q: string, fetcher: typeof fetch = fetch): Promise<Place[]> {
  const query = q.trim().slice(0, 200);
  if (!query) return [];
  const res = await fetcher(`${GEOCODER}/api/?limit=5&q=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('The map search is not answering. Try again in a minute.');
  const body = (await res.json()) as { features?: PhotonFeature[] };
  return (body.features ?? [])
    .map((f) => {
      const [lng, lat] = f.geometry?.coordinates ?? [NaN, NaN];
      const p = f.properties ?? {};
      const zoom = p.type === 'house' || p.type === 'street' ? 17 : p.type === 'city' || p.type === 'county' || p.type === 'state' ? 12 : 15;
      const pin = Number.isFinite(lat) && Number.isFinite(lng) ? parsePin(formatPin({ lat, lng, zoom })) : null;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const parts = [p.name, street, p.city ?? p.town ?? p.village, p.state, p.country].filter((x): x is string => !!x);
      const name = parts.filter((x, i) => parts.indexOf(x) === i).join(', ');
      return pin && name ? { name, pin } : null;
    })
    .filter((p): p is Place => !!p);
}
