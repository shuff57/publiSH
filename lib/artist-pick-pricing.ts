export const MAX_PROUD_TO_PAY_CENTS = 99900;

export interface ArtistPickInput {
  menuId: number;
  baseCents: number;
  extraCents: number;
}

export function readArtistPick(value: unknown): ArtistPickInput | null {
  if (!value || typeof value !== 'object') return null;
  const { menuId, baseCents, extraCents } = value as ArtistPickInput;
  if (!Number.isSafeInteger(menuId) || menuId < 1 || !Number.isInteger(baseCents) || baseCents < 50 ||
      !Number.isInteger(extraCents) || extraCents < 0 || extraCents > MAX_PROUD_TO_PAY_CENTS) return null;
  return { menuId, baseCents, extraCents };
}

export function artistPickTaxLine(input: ArtistPickInput) {
  return { amountCents: input.baseCents + input.extraCents, reference: `artist-pick-${input.menuId}` };
}
