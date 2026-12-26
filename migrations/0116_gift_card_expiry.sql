-- Customer tools 6, gift cards PR C (lib/gift-cards.ts): promotional cards expire (owner, 2026-12-12). California exempts
-- a promotional gift certificate from Civil Code 1749.5 (no expiry, under-$15 cash-out) only if its expiration date is
-- printed in capitals on its front (1749.5(e)(1)); Regulation E treats it as promotional when it says so and shows the
-- date (12 CFR 1005.20(a)(4)(iii)). The site-local date (YYYY-MM-DD) it can last be used; NULL never expires, which is
-- every bought card and its top-ups. An expired card takes no new holds; a hold already placed settles as normal, and the
-- daily job closes what's left (a close move, reason "expired").
ALTER TABLE gift_cards ADD COLUMN expires_at TEXT;
