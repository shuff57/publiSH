-- "Apply new prices" waiting for a site (lib/billing-addons.ts; publiSH's own Worker only, review #114 follow-up): noted
-- for every site with a subscription when the owner applies new add-on prices, and cleared by the sync that moves that
-- site's add-ons. A site whose payment is overdue (or that Stripe said no to) keeps its note, so its first sync after it
-- pays moves it then: the webhook's, on the payment that ends the overdue, or the daily pass. `prices`: the price table the
-- owner applied (lib/billing-addons.ts priceTable); if today's prices are different by then (a newer change, still under
-- notice), the note is dropped and the site stays where it is, never moved to prices the owner didn't apply (review #122).
CREATE TABLE IF NOT EXISTS addon_price_moves (
  site_key TEXT PRIMARY KEY,
  prices TEXT NOT NULL,
  requested_at TEXT NOT NULL
);
