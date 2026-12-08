import Link from 'next/link';

/** The forgot-password and reset pages after the grace period (lib/auth/grace.ts): the LeftHandDev account is the password. */
export default function PasswordsEnded() {
  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Reset Password</h1>
        </div>
        <p className="auth-message" role="status">
          This site no longer has passwords of its own. Sign in with LeftHandDev, and reset your password there if you
          have forgotten it.
        </p>
        <div className="auth-foot auth-foot--center">
          <Link href="/login">Go to sign in</Link>
        </div>
      </div>
    </div>
  );
}
