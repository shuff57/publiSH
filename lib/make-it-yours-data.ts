import { isOpenPreview } from './preview';
import { site } from './site';
import type { SiteProfile } from './site-profile';
import { tourView, type TourView } from './make-it-yours';

/** First offered on a client preview once Home is published. A started tour survives launch. */
export function offersTour(homePublished: boolean, started = false): boolean {
  return !site().showcase && (started || (isOpenPreview() && homePublished));
}

/** A read-only gate: checking progress must never publish a scheduled page. */
export async function homePublished(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT published IS NOT NULL AS published FROM site_pages WHERE key = ?')
    .bind('home').first<{ published: number }>();
  return !!row?.published;
}

export async function readTour(db: D1Database, profile: SiteProfile): Promise<TourView | null> {
  try {
    if (site().showcase || (!isOpenPreview() && !profile.tour.startedAt)) return null;
    if (!offersTour(profile.tour.startedAt ? false : await homePublished(db), !!profile.tour.startedAt)) return null;
    return tourView(profile.tour);
  } catch (err) {
    console.error('[make-it-yours] read failed', err instanceof Error ? err.name : 'error');
    return null;
  }
}
