import { passwordLoginAllowed } from '@/lib/auth/grace';
import PasswordsEnded from '@/components/PasswordsEnded';
import ForgotPasswordClient from './ForgotPasswordClient';

export const metadata = { title: 'Reset password' };
// Whether passwords still work is decided on every request (lib/auth/grace.ts).
export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  return passwordLoginAllowed() ? <ForgotPasswordClient /> : <PasswordsEnded />;
}
