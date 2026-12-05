'use client';

import { signOut } from 'next-auth/react';

interface Props {
  className?: string;
  label?: string;
  callbackUrl?: string;
}

// Client-side signOut. Uses next-auth/react which (a) attaches the csrfToken
// automatically — fixing the prior MissingCSRF that a raw form POST to
// /api/auth/signout produced — and (b) invalidates the SessionProvider cache
// in-place, so useSession() across the app immediately sees the cleared
// session. A server-action signOut + redirect leaves the SessionProvider
// stale because the post-action soft-nav doesn't remount the provider,
// which is why the header kept showing the old role after sign-out.
export default function SignOutButton({ className, label = 'Sign Out', callbackUrl = '/' }: Props) {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl })}
      className={className}
    >
      {label}
    </button>
  );
}
