/** "$28" for whole dollars, "$28.50" otherwise. Menu prices read cleaner without ".00". */
export function menuPrice(n: number): string {
  return Number.isInteger(n)
    ? `$${n.toLocaleString('en-US')}`
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}
