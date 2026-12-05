import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Suppress the Referer header on outbound requests from this page so the
// reset token in the URL doesn't leak to analytics beacons, image CDNs, or
// any third-party script. Next.js renders this into <meta name="referrer">
// in the response head, before any client script runs.
//
// Also block search-engine indexing — the token URL has no reason to be
// in any index.
export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function ResetPasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
