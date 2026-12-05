// Shop pages offered in link fields and menus (the owner's own pages are added to these).
// A plain module, so both the server pages and the client editor can import the list.
export const SITE_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/#menu', label: 'The menu' },
  { href: '/menus', label: 'Past menus' },
  { href: '/maker', label: 'The maker' },
  { href: '/custom', label: 'Bespoke pieces & repairs' },
  { href: '/custom?topic=repair', label: 'Ask about a repair' },
  { href: '/custom#form', label: 'Contact' },
  { href: '/shipping', label: 'Shipping' },
  { href: '/returns', label: 'Returns' },
];
