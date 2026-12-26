import ContactForm from './ContactForm';
import styles from './Contact.module.css';

/** A drop store's contact page at /contact: its own form, handled by this site (app/api/contact). */
export default function DropContactPage({ intro }: { intro?: string }) {
  return (
    <div className={`site-container ${styles.page}`}>
      <div className={styles.inner}>
        <h1 className={`page-title ${styles.title}`}>Contact</h1>
        <p className={styles.intro}>{intro ?? 'Questions, or just want to say hello? Reach out.'}</p>
        <ContactForm />
      </div>
    </div>
  );
}
