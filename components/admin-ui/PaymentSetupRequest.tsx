'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import type { PaymentRequestMode } from '@/lib/payment-setup';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

// Share a confirmed send across Settings and the header. The server
// reads the delivery log on reload. A manual email reminder is a separate state.
const PaymentRequest = createContext({
  siteName: '', siteUrl: '', requested: false, sentAt: '', confirm: () => {},
});

export function PaymentRequestProvider({ siteName, siteUrl, requested, children }: {
  siteName: string; siteUrl: string; requested: boolean; children: ReactNode;
}) {
  const [sentAt, setSentAt] = useState('');
  const confirm = () => setSentAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  return <PaymentRequest.Provider value={{ siteName, siteUrl, requested: requested || !!sentAt, sentAt, confirm }}>
    {children}
  </PaymentRequest.Provider>;
}

export const usePaymentRequest = () => useContext(PaymentRequest);

export function paymentEmail(siteName: string) {
  const message = 'Please help me connect payments for ' + siteName + ' so I can open my shop.';
  const address = 'support@lefthanddev.com';
  const href = 'mailto:' + address + '?subject=' + encodeURIComponent('Finish setup for ' + siteName) +
    '&body=' + encodeURIComponent(message);
  return { address, message, href };
}

export default function PaymentSetupRequest({ mode, onSent }: { mode: Exclude<PaymentRequestMode, 'manual'>; onSent: () => void }) {
  const { siteName, siteUrl, sentAt, confirm } = usePaymentRequest();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/payment-setup', { method: 'POST' });
      const result = await res.json() as { success?: boolean; data?: { sent?: boolean }; error?: string };
      if (res.ok && result.success && result.data?.sent) {
        confirm();
        onSent();
      }
      else setError(result.error || 'Could not send the request. Try again.');
    } catch {
      setError('Couldn’t confirm the request. Check Settings before trying again.');
    } finally {
      setBusy(false);
    }
  }

  const shop = <><strong>{siteName}</strong>{siteUrl && <> at <strong>{siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}</strong></>}</>;
  if (mode === 'sent') return <p role="status"><strong>✓ Request sent{sentAt && ' at ' + sentAt}.</strong> We asked support to connect payments for {shop}.</p>;
  return <>
    <p>Ask support to set up payments for {shop}. You can keep editing while they connect your shop.</p>
    <button className={ui.primary} type="button" disabled={busy} onClick={request}>
      {busy ? 'Sending…' : 'Send payment setup request'}
    </button>
    {error && <p role="alert">{error}</p>}
  </>;
}
