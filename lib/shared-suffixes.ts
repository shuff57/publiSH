// Names people register UNDER, never a domain of their own: country second levels (co.uk) and shared hosting suffixes
// (github.io). Only a guard, not the full public suffix list, and a second line: a mail domain must also be the website
// domain or a parent of it, saved by the owner on the board (lib/site-mail.ts), and a newsletter sends only From
// news@news.<exactly that domain> once its records are green (the board's answer names that domain), so a suffix
// missing here can't by itself let a site send from someone else's domain. Relative imports only: the Worker reads it.

export const SHARED_SUFFIXES: ReadonlySet<string> = new Set([
  // Country second levels.
  'co.uk', 'org.uk', 'me.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.jp', 'com.br', 'co.za', 'com.mx', 'co.in', 'com.cn', 'com.tw',
  'co.kr', 'com.sg', 'com.hk', 'co.il', 'com.tr', 'com.ar', 'com.de', 'co.at', 'or.at', 'co.th', 'co.id', 'com.my',
  'com.ph', 'com.vn', 'com.pl', 'com.ua', 'com.ru', 'net.cn', 'org.cn',
  // IDN second levels, in their ASCII (punycode) form: 公司.cn, 網路.cn, 网络.cn.
  'xn--55qx5d.cn', 'xn--io0a7i.cn', 'xn--od0alg.cn',
  // Shared hosting: everyone's site sits under these.
  // (lefthanddev.com and workers.dev are refused on their own, with their own reasons.)
  'github.io', 'gitlab.io', 'pages.dev', 'netlify.app', 'vercel.app', 'herokuapp.com', 'web.app',
  'firebaseapp.com', 'blogspot.com', 'wordpress.com', 'wixsite.com', 'squarespace.com', 'myshopify.com', 'carrd.co',
]);

/** A shared suffix itself, or a single label (a top-level domain): never a domain of anyone's own. */
export const isSharedSuffix = (domain: string) => !domain.includes('.') || SHARED_SUFFIXES.has(domain.toLowerCase());
