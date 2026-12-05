/** Largest quantity accepted on one checkout line. */
export const MAX_LINE_QTY = 1000;

/** True when qty is a positive integer no larger than MAX_LINE_QTY. */
export function isValidLineQty(qty: unknown): qty is number {
  return typeof qty === 'number' && Number.isInteger(qty) && qty >= 1 && qty <= MAX_LINE_QTY;
}
