'use client';

import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react';
import { usePaymentRequest } from './PaymentSetupRequest';
import { useSetupReminder } from './useSetupReminder';
import { OPEN_ASKED_EVENT } from './useAskToOpen';
import { forgetAsked, noteAsked } from '@/lib/owner-look';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import styles from '@/app/(admin)/admin/admin-layout.module.css';

export default function ShopStatusLink({ live, paymentsNeeded, shop, preview, openAsked }: {
  live: boolean; preview?: 'Trial' | 'Preview'; /** The team has been asked to open it. */ openAsked?: boolean; paymentsNeeded: boolean; shop: boolean;
}) {
  const path = usePathname();
  const [ready, setReady] = useState(!paymentsNeeded);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    const hear = () => setAsked(true);
    window.addEventListener(OPEN_ASKED_EVENT, hear);
    return () => window.removeEventListener(OPEN_ASKED_EVENT, hear);
  }, []);

  // What the site knows wins over what this tab remembers.
  useEffect(() => { if (openAsked) noteAsked(); else if (openAsked === false) forgetAsked(); }, [openAsked]);

  // The settings form handles its own checks. Elsewhere, update only the
  // badge so a recheck cannot reset the form the owner is working on.
  useEffect(() => {
    if (live || !shop || path === '/admin/settings') return;
    const controller = new AbortController();
    let checking = false;
    let checkAgain = false;
    const check = async () => {
      if (controller.signal.aborted || document.visibilityState !== 'visible') return;
      // The current request may predate a change made in another tab. Coalesce
      // focus and visibility events into one fresh check when it finishes.
      if (checking) {
        checkAgain = true;
        return;
      }
      checking = true;
      checkAgain = false;
      try {
        const response = await fetch('/api/admin/live', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const body = await response.json() as { success?: boolean; data?: { paymentsReady?: boolean } };
        if (!controller.signal.aborted && body.success && typeof body.data?.paymentsReady === 'boolean')
          setReady(body.data.paymentsReady);
      } catch {
        // Keep the last verified state when the network is unavailable.
      } finally {
        checking = false;
        if (checkAgain) void check();
      }
    };
    void check();
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 60000);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [live, path, shop]);

  const paymentsReady = path === '/admin/settings' ? !paymentsNeeded : ready;
  const { requested } = usePaymentRequest();
  const { marked } = useSetupReminder(shop && !live && !paymentsReady);
  // Open to everybody: nothing to look after here.
  if (live && !preview) return null;
  return (
    <Link href={preview ? '/admin/open' : '/admin/settings#launch'} className={styles.stateBar} aria-current={path === (preview ? '/admin/open' : '/admin/settings') ? 'page' : undefined}>
      <i aria-hidden="true" />
      {/* A site still being made: one page says who sees it and how it opens (components/admin-ui/OpenMySite.tsx). */}
      <span>{preview === 'Preview' ? (asked || openAsked ? 'You asked us to open it' : 'Not open yet') : preview === 'Trial' ? 'Your site is open' : 'Site offline'}
        {!preview && shop && <small aria-live="polite">{paymentsReady ? 'Payments ready' : requested ? 'Payments pending' : marked ? 'Email marked sent' : 'Payment setup'}</small>}
      </span>
      <CaretRight size={14} weight="bold" aria-hidden />
    </Link>
  );
}
