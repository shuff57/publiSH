import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getPiecesForCheckout, getSettings } from '@/lib/catalog';
import { priceLine, shippingFor, toCents, type Fulfillment } from '@/lib/checkout/pricing';
import { privateLineOk } from '@/lib/private-listings';
import { calculateTax, getTaxSettings, pickupAddressComplete, type TaxAddress } from '@/lib/tax';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import type { ApiResponse } from '@/lib/types';

// POST /api/checkout/tax: the sales tax preview shown at checkout before paying. Priced from the
// database, never from the browser; the checkout route recalculates when the order is created.
export interface TaxPreview {
  enabled: boolean;
  taxCents: number;
}

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const db = getD1();
  const tax = await getTaxSettings(db);
  if (!tax.enabled) return NextResponse.json<ApiResponse<TaxPreview>>({ success: true, data: { enabled: false, taxCents: 0 } });
  const limited = await limitByIp(req, 'taxQuote');
  if (limited) return limited;

  let body: { items?: { productId: number; qty: number; finish?: string; size?: string; text?: string; token?: string }[]; fulfillment?: string; address?: Partial<TaxAddress> };
  try {
    body = await req.json();
  } catch {
    return bad('Invalid JSON body');
  }
  const fulfillment: Fulfillment = body.fulfillment === 'pickup' ? 'pickup' : 'ship';
  const items = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
  if (!items.length) return bad('Your cart is empty.');

  let address: TaxAddress;
  if (fulfillment === 'pickup') {
    if (!pickupAddressComplete(tax.pickupAddress)) return bad('Sales tax is not set up for pickup yet.', 503);
    address = tax.pickupAddress;
  } else {
    const a = body.address ?? {};
    address = { line1: str(a.line1, 200), line2: str(a.line2, 200) || null, city: str(a.city, 100), state: str(a.state, 50), postal_code: str(a.postal_code, 20), country: 'US' };
    if (!address.line1 || !address.city || !address.state || !address.postal_code) return bad('Add a complete address.');
  }

  const pieces = await getPiecesForCheckout(db, items.map((l) => Number(l.productId)));
  const lines = [];
  for (const l of items) {
    const found = pieces.get(Number(l.productId));
    const qty = Number(l.qty);
    if (!found || !Number.isInteger(qty) || qty < 1 || qty > 99) return bad('A piece in your cart is no longer available.', 410);
    const ok = found.privateToken
      ? privateLineOk({ private_token: found.privateToken, private_expires_at: found.privateExpiresAt }, l.token)
      : found.onCurrentMenu;
    if (!ok) return bad('A piece in your cart is no longer available.', 410);
    const priced = priceLine(found.piece, { finish: str(l.finish, 60), size: str(l.size, 60), text: str(l.text, 300) });
    if (!priced.ok) return bad(priced.error);
    lines.push({ amountCents: toCents(priced.unitPrice) * qty, reference: `piece-${found.piece.id}` });
  }
  const subtotalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const shippingCents = toCents(shippingFor(subtotalCents / 100, fulfillment, await getSettings(db)));
  try {
    const q = await calculateTax(lines, shippingCents, address);
    return NextResponse.json<ApiResponse<TaxPreview>>({ success: true, data: { enabled: true, taxCents: q.taxCents } });
  } catch (err) {
    console.error('[tax] preview failed', err instanceof Error ? err.message : err);
    return bad('We could not work out the sales tax right now. Please try again in a minute.', 503);
  }
}
