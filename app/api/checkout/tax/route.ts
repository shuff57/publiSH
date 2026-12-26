import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { orderSums, type Fulfillment } from '@/lib/checkout/pricing';
import { artistPickPriceIsCurrent } from '@/lib/artist-picks';
import { artistPickTaxLine, readArtistPick } from '@/lib/artist-pick-pricing';
import { previewChoice } from '@/lib/checkout/discount-choice';
import { quoteLines } from '@/lib/checkout/quote-lines';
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

  let body: { items?: unknown; fulfillment?: string; address?: Partial<TaxAddress>; codePass?: unknown; artistPick?: unknown };
  try {
    body = await req.json();
  } catch {
    return bad('Invalid JSON body');
  }
  const fulfillment: Fulfillment = body.fulfillment === 'pickup' ? 'pickup' : 'ship';
  const items = body.items;

  let address: TaxAddress;
  if (fulfillment === 'pickup') {
    if (!pickupAddressComplete(tax.pickupAddress)) return bad('Sales tax is not set up for pickup yet.', 503);
    address = tax.pickupAddress;
  } else {
    const a = body.address ?? {};
    address = { line1: str(a.line1, 200), line2: str(a.line2, 200) || null, city: str(a.city, 100), state: str(a.state, 50), postal_code: str(a.postal_code, 20), country: 'US' };
    if (!address.line1 || !address.city || !address.state || !address.postal_code) return bad('Add a complete address.');
  }

  const artistPick = readArtistPick(body.artistPick);
  if (body.artistPick !== undefined && (!artistPick || !(await artistPickPriceIsCurrent(db, artistPick)))) {
    return bad('This collection or price changed. Return to the collection to check availability.', 409);
  }
  const settings = await getSettings(db);
  let lines: { amountCents: number; reference: string }[];
  let shippingCents: number;
  if (artistPick) {
    lines = [artistPickTaxLine(artistPick)];
    shippingCents = orderSums([artistPick.baseCents], fulfillment, settings, null).shippingCents;
  } else {
    const priced = await quoteLines(db, items);
    if (!priced.ok) return bad(priced.error, priced.status);
    const sums = (await previewChoice(db, priced.lines, body.codePass, fulfillment, settings)).chosen;
    lines = priced.lines.map((l, i) => ({ amountCents: sums.taxableLines[i], reference: l.reference }));
    shippingCents = sums.shippingCents;
  }
  try {
    const q = await calculateTax(lines, shippingCents, address);
    return NextResponse.json<ApiResponse<TaxPreview>>({ success: true, data: { enabled: true, taxCents: q.taxCents } });
  } catch (err) {
    console.error('[tax] preview failed', err instanceof Error ? err.message : err);
    return bad('We could not work out the sales tax right now. Please try again in a minute.', 503);
  }
}
