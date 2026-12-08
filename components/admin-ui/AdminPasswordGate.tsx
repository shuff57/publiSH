import { passwordLoginAllowed } from '@/lib/auth/grace';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import AdminPasswordForm from './AdminPasswordForm';

/**
 * "Your password" on admin Settings while the grace period lasts (lib/auth/grace.ts). After it admins sign in
 * with LeftHandDev and the shop has no password to change, so the form gives way to a pointer.
 */
export default function AdminPasswordGate() {
  if (passwordLoginAllowed()) return <AdminPasswordForm />;
  return (
    <section className={ui.section} aria-labelledby="pw-title">
      <h2 id="pw-title" className={ui.sectionTitle}>Your password</h2>
      <p>You sign in with your LeftHandDev account, so your password lives there. Change it at lefthanddev.com.</p>
    </section>
  );
}
