import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { pickupAddressComplete, saveTaxSettings, stripeTaxProblems, type TaxAddress } from '@/lib/tax';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// PUT /api/admin/tax: { enabled, pickupAddress }. Turning tax on is refused until Stripe Tax is set
// up and registered (or every order would show $0 tax) and, if pickup is offered, the pickup
// address is complete (pickup orders are taxed there).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { enabled?: unknown; pickupAddress?: Partial<TaxAddress> };
  const a = b.pickupAddress ?? {};
  const pickupAddress: TaxAddress = {
    line1: str(a.line1, 200),
    city: str(a.city, 100),
    state: str(a.state, 2).toUpperCase() || 'CA',
    postal_code: str(a.postal_code, 10),
    country: 'US',
  };
  if (pickupAddress.postal_code && !/^\d{5}(-\d{4})?$/.test(pickupAddress.postal_code)) return fail('The ZIP code is not valid.');
  const enabled = b.enabled === true;
  const db = getD1();
  if (enabled) {
    if ((await getSettings(db)).pickupEnabled && !pickupAddressComplete(pickupAddress)) {
      return fail('Add the full pickup address first: pickup orders are taxed there.');
    }
    const problems = await stripeTaxProblems();
    if (problems.length) return fail(problems.join(' '), 409);
  }
  await saveTaxSettings(db, { enabled, pickupAddress });
  return ok({ enabled });
}
