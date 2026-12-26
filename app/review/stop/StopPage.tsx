import { site } from '@/lib/site';
import StopButton from './StopButton';
import styles from '../[token]/review.module.css';

/**
 * What both "Don't ask me again" pages say (lib/review-optout.ts): the one from an order's review email and the one from
 * a Google review email. Opening it changes nothing; only the button stores the opt-out.
 */
export default function StopPage({ action }: { action: string }) {
  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>Review emails</p>
      <h1 className={styles.title}>Don&rsquo;t ask me again</h1>
      <p className={styles.intro}>
        {site().name} sometimes emails to ask for a review: after an order, the day after a class, or with a link we send
        you ourselves. Press the button and we won&rsquo;t ask you for a review again, in any of these ways. It
        doesn&rsquo;t change anything else: order, booking and delivery emails still come.
      </p>
      <StopButton action={action} />
    </div>
  );
}
