// Whether visitors can book right now. The booking API (app/api/classes/book) refuses on a preview and until the site
// is open, so the admin must not say "People can book it now" there.
import { getShopStatus } from './go-live';
import { isOpenPreview } from './preview';
import { site } from './site';

export async function bookingsOpen(db: D1Database): Promise<boolean> {
  return !isOpenPreview() && !site().showcase && (await getShopStatus(db)).live;
}
