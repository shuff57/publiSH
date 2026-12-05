import BuiltPage from '@/components/site-sections/BuiltPage';
import SignupClient from './SignupClient';

export const metadata = { title: 'Create an account' };
// Laid out in Admin → Pages → Create an account; the form itself is fixed.
export const dynamic = 'force-dynamic';

export default function SignupPage() {
  return (
    <BuiltPage pageKey="signup" title="Create an account">
      <SignupClient />
    </BuiltPage>
  );
}
