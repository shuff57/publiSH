'use client';

// The unticked "Email me a reminder if I don't finish" box at checkout (lib/cart-reminders.ts; shown only where the
// reminders run and the client has them on). Ticked with an email typed, it saves the address and the cart's pieces and
// options (app/api/checkout/remind; never personalised wording or a private listing), and keeps them in step as either
// changes. Unticked, what was saved goes. This browser keeps a random handle for its row (sessionStorage), nothing else.
// The ordering (one request at a time; ticked after a reload only while its reminder is still saved) is lib/cart-tick-sync.ts.
import { useEffect, useRef, useState } from 'react';
import { REMIND_HANDLE_KEY as KEY, TickSync, type Sent, type TickNote } from '@/lib/cart-tick-sync';
import styles from './checkout.module.css';

const plain = (e: string) => /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(e.trim());

const io = {
  read(): string | null {
    try {
      return sessionStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  write(h: string | null) {
    try {
      if (h) sessionStorage.setItem(KEY, h);
      else sessionStorage.removeItem(KEY);
    } catch {}
  },
  async send(method: 'POST' | 'DELETE', body: object): Promise<Sent> {
    try {
      const res = await fetch('/api/checkout/remind', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true });
      const json = (await res.json().catch(() => ({}))) as { data?: { handle?: string | null; stale?: boolean } };
      return { ok: res.ok, handle: json.data?.handle ?? null, stale: res.ok && json.data?.stale === true };
    } catch {
      return { ok: false, handle: null };
    }
  },
};

export default function RemindBox({ email, items }: { email: string; items: { productId: number; qty: number; finish?: string; size?: string; text?: string; token?: string }[] }) {
  // Checkout draws this only after the cart has loaded in the browser, so sessionStorage can be read here.
  const [sync] = useState(() => new TickSync(io));
  const [on, setOn] = useState(false);
  const [note, setNote] = useState<TickNote | null>(null);
  const last = useRef('');

  // A handle held from before ticks the box only once the server says its reminder is still saved.
  useEffect(() => {
    const stop = sync.listen((ticked, why) => {
      if (!ticked) last.current = '';
      setOn(ticked);
      setNote(why ?? null);
    });
    void sync.start();
    return stop;
  }, [sync]);

  // Saved (or updated) a moment after the box, the email or the cart last changed, with a plain address only.
  useEffect(() => {
    if (!on || !plain(email) || !items.length) return;
    const body = { email: email.trim(), items };
    const sig = JSON.stringify(body);
    if (sig === last.current) return;
    const t = setTimeout(() => {
      last.current = sig;
      void sync.save(body);
    }, 800);
    return () => clearTimeout(t);
  }, [on, email, items, sync]);

  function toggle(next: boolean) {
    setOn(next);
    setNote(null);
    if (next) sync.tick();
    else {
      last.current = '';
      void sync.untick();
    }
  }

  return (
    <div className={styles.remind}>
      <label className={styles.remindLabel}>
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> Email me a reminder if I don&rsquo;t finish
      </label>
      <p className={styles.muted}>
        One email, about 3 hours later, only if you don&rsquo;t finish. We keep your email and what&rsquo;s in your cart for it
        from when you tick this until then (2 days at most). Untick it to delete them.
      </p>
      {note && (
        <p className={styles.muted} role="status">
          {note === 'gone' ? 'That reminder was already sent or is no longer needed. Tick the box again for a new one.' : 'We couldn’t remove your reminder just now. Untick the box again to try.'}
        </p>
      )}
    </div>
  );
}
