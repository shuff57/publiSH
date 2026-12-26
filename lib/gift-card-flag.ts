// Whether gift cards (lib/gift-cards.ts) can be sold at all. True since spending them at checkout shipped (customer tools
// 6, PR B): a card nobody can spend must never be sold. While false the admin can't switch them on and every gift card
// page and route answers 404. Each site still sells them only once its client switches them on. Its own file, so tests
// can turn it off. No imports.
export const GIFT_CARDS_SELLABLE = true;
