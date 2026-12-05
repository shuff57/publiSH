// Self-hosted at build time by next/font/google: the woff2 files are
// downloaded once during the build and served from our own origin, so
// visitors never contact Google. Each loader exposes a CSS variable that
// the cssStack entries in lib/fonts.ts reference. Options must be literals.
import {
  Bebas_Neue,
  Bricolage_Grotesque,
  Cormorant_Garamond,
  DM_Serif_Display,
  Montserrat,
  Playfair_Display,
  Space_Grotesk,
} from 'next/font/google';

// Left Hand Dev's typeface (the "Bricolage" pairing). Variable weight and width (LHD sets narrower
// headings with font-stretch). Not preloaded: only sites that pick it download it.
const bricolage = Bricolage_Grotesque({ subsets: ['latin', 'latin-ext'], axes: ['wdth'], display: 'swap', preload: false, variable: '--font-bricolage' });
const bebas = Bebas_Neue({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--font-bebas-neue' });
const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-cormorant-garamond',
});
const dmSerif = DM_Serif_Display({ subsets: ['latin'], weight: '400', display: 'swap', variable: '--font-dm-serif-display' });
const montserrat = Montserrat({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-montserrat',
});
const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-playfair-display',
});
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-space-grotesk',
});

// Space-separated classes for <html>; each one defines its font's variable.
export const FONT_VARIABLE_CLASSES = [
  bebas,
  bricolage,
  cormorant,
  dmSerif,
  montserrat,
  playfair,
  spaceGrotesk,
]
  .map((f) => f.variable)
  .join(' ');
