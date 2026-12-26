// Words both sides of the "Made together" credits show (components/showcase/CreditsPanel.tsx on publiSH,
// components/admin-ui/MadeWithPanel.tsx on a hosted shop). A removal leaves publiSH's directory at once; a hosted shop
// shows its own copy, refreshed at most hourly when its pages are visited, and shows nothing once the copy is three
// days old (lib/credits-site.ts SHOW_MAX_AGE_SEC). No ping from publiSH: that would be a new signed route on every site.
export const REMOVED_NOTE = 'Removed. It’s off the makers market now, and off the shops’ own pages within a few hours (at most 3 days).';
