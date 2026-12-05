import BuiltPage from '@/components/site-sections/BuiltPage';
import LoginClient from './LoginClient';

export const metadata = { title: 'Sign in' };
// Laid out in Admin → Pages → Sign in; the form itself is fixed.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <BuiltPage pageKey="login" title="Sign in">
      <LoginClient />
    </BuiltPage>
  );
}
