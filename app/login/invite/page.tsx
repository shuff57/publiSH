import type { Metadata } from 'next';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import PasswordsEnded from '@/components/PasswordsEnded';
import AdminInviteClient from './AdminInviteClient';

// An invited admin sets their own password here (lib/admin-invites.ts). The token is in the address's #fragment, so
// it never reaches a server log; the page reads it in the browser. Under /login: no site CSS (lib/custom-css.ts), and
// on a site with its own domain it stays on the sign-in address (lib/site-domain.ts).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Set your password', referrer: 'no-referrer', robots: { index: false, follow: false } };

export default function AdminInvitePage() {
  if (!passwordLoginAllowed()) return <PasswordsEnded />;
  return <AdminInviteClient />;
}
