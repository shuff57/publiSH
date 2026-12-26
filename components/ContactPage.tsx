import { getD1 } from '@/lib/db';
import { getPublicPiece } from '@/lib/catalog';
import { isAvailable } from '@/lib/catalog-format';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { visitInfo } from '@/lib/visit-site';
import { contactPathOf } from '@/lib/contact-path';
import { nextStop } from '@/lib/next-stop';
import { getSiteCss } from '@/lib/site-theme';
import { menuPrice } from '@/lib/format';
import { wasPriceFor } from '@/lib/was-price';
import { optionName, type Piece } from '@/lib/catalog-types';

/** The product's two choices and the name to put on it, as the link from its page carries them. */
export interface Choice { first?: string; second?: string; words?: string }

/** What the customer chose, only from what the product offers; the words to put on it, cleaned. */
function chosen(p: Piece, choice: Choice = {}) {
  return {
    first: p.finishes.find((f) => f.name === choice.first),
    second: p.sizes.find((s) => s.label === choice.second),
    own: p.personalization ? (choice.words ?? '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, p.personalization.maxLength) : '',
  };
}

/** " (Scent: Cedar, Size: Small)": the same, in the words of the product's page. */
function picked(p: Piece, { first, second, own }: ReturnType<typeof chosen>): string {
  const said = [
    first && `${optionName(p.optionNames, 1)}: ${first.name}`,
    second && `${optionName(p.optionNames, 2)}: ${second.label}`,
    own && `${p.personalization!.label}: ${own}`,
  ].filter(Boolean);
  return said.length ? ` (${said.join(', ')})` : '';
}

/**
 * The contact page (the built-in page "custom", laid out in Admin → Pages), at /custom or /contact
 * (lib/contact-path.ts). Reads ?piece= and ?topic= to start the message; ?first= and ?second= hold what was
 * picked on the product's page (PieceBuy.tsx) and ?words= the name to put on it. Only that product's own choices are taken.
 */
export default async function ContactPage({ piece: slug, topic, ...choice }: { piece?: string; topic?: string } & Choice) {
  const found = slug ? await getPublicPiece(getD1(), slug) : null;
  const picks = found && chosen(found.piece, choice);
  const prefill = found
    ? `I would like the ${found.piece.name}${shopWords(site()).sign ? ` from ${found.menu.title}` : ''}${picked(found.piece, picks!)}. `
    : topic === 'repair'
      ? 'A repair or replacement part: what it is, what broke, and the measurements if you have them. '
      : '';
  const [css, next, visit] = await Promise.all([getSiteCss(getD1()).catch(() => ''), nextStop(getD1()), visitInfo(getD1())]);
  // Over the form, only for something that can be ordered this way now: asking about a sold one is not buying it. A site
  // with its own CSS keeps its page as it was made.
  const added = found && picks ? (picks.first?.priceDelta ?? 0) + (picks.second?.priceDelta ?? 0) + (picks.own ? found.piece.personalization!.price : 0) : 0;
  const before = found ? wasPriceFor(found.piece, added) : null;
  const wanted = !css && found && picks && site().orderBy && isAvailable(found.piece, found.menu) ? {
    name: found.piece.name,
    choices: [picks.first?.name, picks.second?.label, picks.own && `“${picks.own}”`].filter(Boolean).join(', '),
    price: menuPrice(found.piece.price + added),
    ...(before === null ? {} : { was: menuPrice(before) }),
    image: found.piece.images[0] ?? null,
    href: `/piece/${found.piece.slug}`,
  } : null;
  return <BuiltPage pageKey="custom" title={shopWords(site()).custom} ctx={{ bespokePrefill: prefill, wanted, next, visit }} share={{ path: contactPathOf(site()) }} />;
}
