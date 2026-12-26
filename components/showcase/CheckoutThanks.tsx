// Back on Pricing after Checkout (lib/billing-stripe.ts sends success_url with ?thanks=1, cancel_url with
// nothing): says what Stripe received and what has not happened yet. The plan is not on until Stripe tells us
// the subscription is active: Checkout makes it "incomplete" (ignored) and then updates it to active, which is
// the event that makes the site a customer. So this must not say the plan is on.
import { SUPPORT_EMAIL } from '@/lib/hosting-terms';
import styles from './CheckoutThanks.module.css';

export default function CheckoutThanks() {
  return (
    <section className={styles.thanks} aria-labelledby="checkout-thanks-title">
      <h2 id="checkout-thanks-title">Thank you. If you have just paid, Stripe has your payment and your new subscription.</h2>
      <p>The plan is not switched on yet. Stripe tells us when the subscription starts, usually within a minute, and then it switches on by itself. Until then the site stays as it was.</p>
      <p>
        You do not need to do anything else. If it has not changed after an hour, write to{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we will sort it out.
      </p>
    </section>
  );
}
