import Link from 'next/link';

// Accounts are LeftHandDev accounts (lib/auth/lefthanddev.ts): this shop takes no sign-ups of its own.
// Anyone can make one at lefthanddev.com, then comes back here and signs in.
const SIGNUP_URL = 'https://lefthanddev.com/signup/';

export default function SignupPage() {
  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Create Account</h1>
        </div>

        <p className="auth-intro">
          Accounts here are LeftHandDev accounts: one login for every Left Hand Dev app. Make yours, verify your email,
          then come back and sign in.
        </p>

        <a href={SIGNUP_URL} className="btn btn-full" data-track="signup_lefthanddev" data-ml-goal="signup_click">
          Create a LeftHandDev account
        </a>

        <p className="muted-text">
          By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
        </p>
        <div className="auth-foot auth-foot--center">
          <Link href="/login">Already have an account? Sign in</Link>
        </div>
      </div>
    </div>
  );
}
