import { passwordLoginAllowed } from '@/lib/auth/grace';
import PasswordsEnded from '@/components/PasswordsEnded';
import ResetPasswordClient from './ResetPasswordClient';

// Whether passwords still work is decided on every request (lib/auth/grace.ts).
export const dynamic = 'force-dynamic';

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  if (!passwordLoginAllowed()) return <PasswordsEnded />;
  const { token } = await params;
  return <ResetPasswordClient token={token} />;
}
