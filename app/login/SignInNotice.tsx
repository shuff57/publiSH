import Link from 'next/link';

/**
 * A refused sign-in, said across the card with the ways forward this site actually has: reset the password
 * (only while the password form exists) and LeftHandDev (only when its button is on the page).
 */
export default function SignInNotice({ message, reset, lefthanddev }: {
  message: string;
  /** The password form is on the page, so "Reset your password" leads somewhere. */
  reset: boolean;
  /** How this page signs in with LeftHandDev: a button's action, a link to publiSH's login page, or not at all. */
  lefthanddev?: { onClick: () => void } | { href: string };
}) {
  const lhd = lefthanddev
    ? 'href' in lefthanddev
      ? <a href={lefthanddev.href}>Sign in with LeftHandDev</a>
      : <button type="button" className="auth-notice-link" onClick={lefthanddev.onClick}>Sign in with LeftHandDev</button>
    : null;
  const resetLink = reset ? <Link href="/forgot-password">Reset your password</Link> : null;
  return (
    <div className="auth-notice" role="alert">
      <p className="auth-notice-text">{message}</p>
      {(lhd || resetLink) && (
        <p className="auth-notice-next">
          {resetLink}
          {resetLink && lhd && <span aria-hidden="true"> &middot; </span>}
          {lhd}
        </p>
      )}
    </div>
  );
}
