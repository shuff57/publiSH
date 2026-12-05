import Link from 'next/link';
import PrivacyRequestForm from './PrivacyRequestForm';
import styles from './request.module.css';
import { LEGAL } from '@/lib/legal';

export const metadata = {
  title: 'Data request',
};

export default function PrivacyRequestPage() {
  return (
    <div className={`site-container ${styles.page}`}>
      <div className={styles.inner}>
        <h1 className={`page-title ${styles.title}`}>Data request</h1>
        <p className={styles.intro}>
          Ask for a copy of the personal data we hold for an email address, or ask us to delete it. We email a
          link to that address first, to check it is yours. Once you click it, the request is logged and we
          carry it out by hand, aiming to reply within 45 days of the day you submitted this form. Deleting does not remove order records we must
          keep for tax; the <Link href="/privacy">Privacy Policy</Link> lists what is kept. If you have an account you can use
          Delete my account on your account page instead. Prefer email? Write to {LEGAL.supportEmail}.
        </p>

        <PrivacyRequestForm />
      </div>
    </div>
  );
}
