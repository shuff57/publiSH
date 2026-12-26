// The bookings made on this device, so the way back to one is on the site and not only in an email
// (components/MyBookings.tsx). Kept in the browser (local storage), never sent anywhere, and dropped once the class has
// begun or the booking is cancelled. The booking page's own link is what lets someone cancel, exactly as in the email.
const KEY = 'my-bookings';
const MOST = 10;

export interface MyBooking {
  /** The booking page's private token. */
  token: string;
  /** The class's name, and its first day and time in words. */
  name: string;
  when: string;
  /** When it begins, in milliseconds: it is not shown after that. */
  begins: number;
  /** Its day can be changed too (lib/classes.ts canMove). */
  change?: boolean;
}

const ok = (b: Partial<MyBooking> | null): b is MyBooking =>
  !!b && typeof b.token === 'string' && /^[\w-]{10,200}$/.test(b.token) && typeof b.name === 'string' && typeof b.when === 'string' && typeof b.begins === 'number';

export function myBookings(now = Date.now()): MyBooking[] {
  try {
    const kept = localStorage.getItem(KEY);
    if (!kept) return [];
    const list = JSON.parse(kept) as unknown;
    const all = Array.isArray(list) ? list : [];
    const next = all.filter(ok).filter((b) => b.begins > now).sort((a, b) => a.begins - b.begins);
    // A class that has begun is not only hidden: its private link leaves this device.
    if (next.length !== all.length || !Array.isArray(list)) put(next);
    return next;
  } catch {
    return [];
  }
}

function put(list: MyBooking[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify([...list].sort((a, b) => a.begins - b.begins).slice(0, MOST)));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is off: the emailed link is still the way back.
  }
}

export const rememberBooking = (b: MyBooking): void => put([...myBookings().filter((x) => x.token !== b.token), b]);
export const forgetBooking = (token: string): void => put(myBookings().filter((x) => x.token !== token));
/** Someone else's turn at this device. */
export const forgetAll = (): void => put([]);
