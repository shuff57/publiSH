export interface FontOption {
  family: string;
  label: string;
  weights: number[];
  cssStack: string;
}

export const FONTS: FontOption[] = [
  {
    family: 'Cormorant Garamond',
    label: 'Cormorant Garamond — editorial serif',
    weights: [300, 400, 500, 600],
    cssStack: "var(--font-cormorant-garamond), 'Cormorant Garamond', Georgia, serif",
  },
  {
    family: 'Playfair Display',
    label: 'Playfair Display — dramatic serif',
    weights: [400, 500, 600, 700],
    cssStack: "var(--font-playfair-display), 'Playfair Display', Georgia, serif",
  },
  {
    family: 'DM Serif Display',
    label: 'DM Serif Display — high-contrast serif',
    weights: [400],
    cssStack: "var(--font-dm-serif-display), 'DM Serif Display', Georgia, serif",
  },
  {
    family: 'Montserrat',
    label: 'Montserrat — clean sans',
    weights: [300, 400, 500, 600, 700],
    cssStack: "var(--font-montserrat), 'Montserrat', Helvetica, Arial, sans-serif",
  },
  {
    family: 'Space Grotesk',
    label: 'Space Grotesk — modern sans',
    weights: [300, 400, 500, 600, 700],
    cssStack: "var(--font-space-grotesk), 'Space Grotesk', Helvetica, Arial, sans-serif",
  },
  {
    family: 'Bebas Neue',
    label: 'Bebas Neue — condensed display',
    weights: [400],
    cssStack: "var(--font-bebas-neue), 'Bebas Neue', Impact, sans-serif",
  },
];

export const DEFAULT_HEADING_FONT = 'Cormorant Garamond';
export const DEFAULT_HEADING_WEIGHT = 400;
export const DEFAULT_BANNER_FONT = 'Montserrat';
export const DEFAULT_BANNER_WEIGHT = 400;

export function getFontStack(family: string | null | undefined): string {
  if (!family) return FONTS[0].cssStack;
  const match = FONTS.find((f) => f.family === family);
  return match?.cssStack ?? FONTS[0].cssStack;
}

export function isValidFontFamily(family: string): boolean {
  return FONTS.some((f) => f.family === family);
}

export function isValidFontWeight(family: string, weight: number): boolean {
  const font = FONTS.find((f) => f.family === family);
  return font ? font.weights.includes(weight) : false;
}
