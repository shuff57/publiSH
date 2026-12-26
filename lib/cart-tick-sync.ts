// Keeps the checkout's "Email me a reminder if I don't finish" box (app/checkout/RemindBox.tsx) and the saved reminder
// (app/api/checkout/remind, lib/cart-reminders.ts) in step. No imports: the browser runs it, the tests drive it.
// - It starts unticked. A handle this browser already holds (a reload, or back from another page) ticks it only once the
//   server says that reminder is still saved; a handle whose reminder is gone (paid, sent, purged) is forgotten. So a
//   later checkout in the same tab never shows a tick the buyer didn't make.
// - Every request goes one after another (one chain): a second save waits for the first and reuses its handle, never
//   making a second row; an untick goes after any save still on its way.
// - A save the server answers "stale" (its reminder is gone) forgets the handle and unticks: it never makes a new row.
// - A save that comes back after the box was unticked is deleted by that untick, which always runs after it.
// - An untick whose delete fails (tried twice) keeps the handle and shows the box ticked again, with a note, so it can be
//   unticked again; the box never shows unticked while the reminder is still saved.

/** The browser's handle for its saved reminder, in sessionStorage. The success page forgets it too. */
export const REMIND_HANDLE_KEY = 'cart-remind-handle';

/** What a request came back with: whether it worked, the saved row's handle (or null), and whether a handle was stale. */
export interface Sent {
  ok: boolean;
  handle: string | null;
  stale?: boolean;
}

export interface TickIo {
  /** POST (save, or check with `check: true`) or DELETE (untick). */
  send(method: 'POST' | 'DELETE', body: object): Promise<Sent>;
  /** This browser's handle (sessionStorage), or null. */
  read(): string | null;
  write(handle: string | null): void;
}

/** Why the box changed by itself: its reminder was gone, or an untick couldn't remove it. */
export type TickNote = 'gone' | 'not-removed';

export class TickSync {
  private chain: Promise<void> = Promise.resolve();
  private on = false;
  /** The buyer has ticked or unticked since the page opened: the start check no longer decides the box. */
  private touched = false;
  private listener: (ticked: boolean, note?: TickNote) => void = () => {};

  constructor(private io: TickIo) {}

  /** Whether the box shows ticked. */
  get ticked(): boolean {
    return this.on;
  }

  /** `fn` is told whenever the box changes by itself (not by the buyer's own click). Returns a function to stop. */
  listen(fn: (ticked: boolean, note?: TickNote) => void): () => void {
    this.listener = fn;
    return () => {
      if (this.listener === fn) this.listener = () => {};
    };
  }

  private set(on: boolean, note?: TickNote) {
    this.on = on;
    this.listener(on, note);
  }

  /** A handle held from before: ticks the box only if its reminder is still saved; a gone one is forgotten. */
  start(): Promise<void> {
    const held = this.io.read();
    if (!held) return this.chain;
    this.chain = this.chain.then(async () => {
      if (this.io.read() !== held) return;
      const r = await this.io.send('POST', { handle: held, check: true });
      if (r.stale) {
        if (this.io.read() === held) this.io.write(null);
        return;
      }
      // Still saved, or the check couldn't tell (offline): show it ticked, so there is always a box to untick.
      if (!this.touched && !this.on) this.set(true);
    });
    return this.chain;
  }

  tick(): void {
    this.touched = true;
    this.on = true;
  }

  /** Saves (or updates) the reminder with this address and cart, after anything already on its way. */
  save(body: { email: string; items: unknown[] }): Promise<void> {
    if (!this.on) return this.chain;
    this.chain = this.chain.then(async () => {
      if (!this.on) return;
      const held = this.io.read();
      const r = await this.io.send('POST', { ...body, handle: held });
      if (r.stale) {
        // Its reminder is gone (paid, sent or purged): forget it and untick; a new one needs a new tick.
        if (this.io.read() === held) this.io.write(null);
        if (this.on) this.set(false, 'gone');
        return;
      }
      if (!r.handle) return;
      // Unticked while it was on its way: the untick's own remove() is queued after this, so it deletes what this saved.
      // (Removing here too would run a second remove(): one failing could re-tick the box, the next clear the handle.)
      this.io.write(r.handle);
    });
    return this.chain;
  }

  /** Unticks: after anything on its way, the saved reminder (if any) is deleted and its handle forgotten. */
  untick(): Promise<void> {
    this.touched = true;
    this.on = false;
    this.chain = this.chain.then(() => this.remove());
    return this.chain;
  }

  /** Deletes the held reminder, trying twice. If it still fails, the handle stays and the box shows ticked again. */
  private async remove(): Promise<void> {
    const handle = this.io.read();
    if (!handle) return;
    let r = await this.io.send('DELETE', { handle });
    if (!r.ok) r = await this.io.send('DELETE', { handle });
    if (r.ok) {
      if (this.io.read() === handle) this.io.write(null);
      return;
    }
    if (!this.on) this.set(true, 'not-removed');
  }
}
