// The ready-made policy packs a site owner can pick in Admin → Policies (docs/policy-picker-design.md).
// A pack is one kind of business (lib/privacy-kinds.ts). In v1 a pick changes the words of the privacy
// page (and the sentences of the terms that differ by kind); which pages a site has (Returns and Shipping)
// still follows what the site really has: a checkout, or orders by message (lib/legal.ts).
// Plain data, so the admin page and its client component can read it.
import { BUSINESS_KINDS, POLICY_WORDING, policyDate, type BusinessKind } from './privacy-kinds';

export interface PolicyPack {
  kind: BusinessKind;
  /** "Shops and makers", as the card's title. */
  title: string;
  /** What kind of business it suits, one line. */
  suits: string;
  /** What reads differently in it, one line. */
  differs: string;
  /** When its words last changed, written out. */
  updated: string;
  /** A short honest note about wording still being written, or ''. */
  note: string;
}

const TITLE: Record<BusinessKind, string> = {
  shops: 'Shops and makers',
  food: 'Food and drink',
  services: 'Services and studios',
  events: 'Events',
};

const SUITS: Record<BusinessKind, string> = {
  shops: 'You sell things you make or stock, and ship or hand them over.',
  food: 'A restaurant, bakery, café or food business.',
  services: 'You do work for people: a studio, a trade, classes, appointments.',
  events: 'You run or host events.',
};

const DIFFERS: Record<BusinessKind, string> = {
  shops: 'Orders are for items; contact messages are questions and custom orders.',
  food: 'Orders are for what you prepare; messages are questions and special orders. Terms add an allergies and food-safety section.',
  services: 'Orders carry out the work you were hired for; messages are enquiries and quotes.',
  events: 'Orders run the event; messages are questions about an event.',
};

// Food's terms hold a bracketed allergen section until the platform owner has written it with the business.
const NOTE: Partial<Record<BusinessKind, string>> = {
  food: 'The terms’ allergy and food-safety section is still being written by Left Hand Dev. Until it is, it shows as a short bracketed note.',
};

export const POLICY_PACKS: readonly PolicyPack[] = BUSINESS_KINDS.map((kind) => ({
  kind,
  title: TITLE[kind],
  suits: SUITS[kind],
  differs: DIFFERS[kind],
  updated: policyDate(POLICY_WORDING[kind].updated),
  note: NOTE[kind] ?? '',
}));
