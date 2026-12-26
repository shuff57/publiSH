/** Accept pasted dollar amounts. Never guess at a misplaced thousands separator. */
export function cleanPrice(input: string): string {
  const amount = input.trim()
    .replace(/^USD\s+/i, '')
    .replace(/\s+(?:USD|each)$/i, '')
    .replace(/^\$\s*/, '');
  if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount)) return input;
  const value = Number(amount.replaceAll(',', ''));
  return value <= 100000 ? value.toFixed(2) : input;
}

/** A proposed correction only. Preserve comma thousands groups and never submit for the owner. */
export function suggestedPrice(input: string): string | null {
  const text = input.trim();
  if (!/^\$?\s*\d+,\d{1,2}$/.test(text)) return null;
  const amount = piecePrice(text.replace(',', '.'));
  return amount > 0 && amount <= 100000 ? amount.toFixed(2) : null;
}

export function piecePrice(input: string): number {
  const amount = cleanPrice(input);
  return /^\d+\.\d\d$/.test(amount) ? Number(amount) : NaN;
}
