// A product's crossed-out "was" price (Admin → Products → More choices). Display only: carts, checkout and orders never
// read it. It is shown only while it is higher than the price, so a price raised later never leaves a false saving.

/** The "was" price to show beside `price + extra`, or null. What a choice adds to the price is added to both. */
export function wasPriceFor(piece: { price: number; wasPrice?: number | null }, extra = 0): number | null {
  const was = piece.wasPrice;
  if (!was || Math.round(was * 100) <= Math.round(piece.price * 100)) return null;
  return Math.round((was + extra) * 100) / 100;
}
