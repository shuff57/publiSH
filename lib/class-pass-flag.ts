// Whether class passes (lib/class-passes.ts) can be sold at all. True since booking with a pass shipped (customer tools 7,
// PR B, lib/class-pass-booking.ts): a pass nobody can book with must never be sold. While false the admin can't switch
// them on and every pass page and route a buyer reaches answers 404. Each site still sells them only once its client
// switches them on. Its own file, so tests can turn it off. No imports.
export const CLASS_PASSES_SELLABLE = true;
