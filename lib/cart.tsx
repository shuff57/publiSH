'use client';

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useMemo,
  type ReactNode,
} from 'react';

export interface CartItem {
  productId: number;
  slug: string;
  name: string;
  image: string | null;
  price: number;
  qty: number;
  size?: string;
  /**
   * 4U3D: stable key for the chosen options (finish, size, personalization), so the same
   * piece with different options is a separate cart line. Older lines fall back to `size`.
   */
  variant?: string;
  /** Human-readable options, e.g. "Evergreen, Large, \"Avery\"". */
  optionsLabel?: string;
  /** The buyer's choices, sent to checkout so the server can re-price the line. */
  choice?: { finish?: string; size?: string; text?: string; token?: string };
  /** Where the cart links back to; private listings use their secret /p/<token> page. Default /piece/<slug>. */
  href?: string;
  /** Final sale catalog item (not returnable). Absent on carts saved before this existed. */
  finalSale?: boolean;
}

type CartAction =
  | { type: 'hydrate'; items: CartItem[] }
  | { type: 'add'; item: CartItem }
  | { type: 'updateQty'; productId: number; size: string | undefined; qty: number }
  | { type: 'remove'; productId: number; size: string | undefined }
  | { type: 'clear' };

// Shared by old and new tabs throughout the site-key rollout.
export const STORAGE_KEY = '3d4u_cart_v1';

/** The line key: `variant` for 4U3D pieces, `size` for lines saved by older code. */
export function lineKey(i: CartItem): string | undefined {
  return i.variant ?? i.size;
}

function sameLine(a: CartItem, productId: number, key: string | undefined): boolean {
  return a.productId === productId && (lineKey(a) ?? null) === (key ?? null);
}

function reducer(state: CartItem[], action: CartAction): CartItem[] {
  switch (action.type) {
    case 'hydrate':
      return action.items;
    case 'add': {
      const { productId } = action.item;
      const size = lineKey(action.item);
      if (state.some((i) => sameLine(i, productId, size))) {
        return state.map((i) =>
          sameLine(i, productId, size) ? { ...i, qty: i.qty + action.item.qty } : i
        );
      }
      return [...state, action.item];
    }
    case 'updateQty': {
      if (action.qty <= 0) {
        return state.filter((i) => !sameLine(i, action.productId, action.size));
      }
      return state.map((i) =>
        sameLine(i, action.productId, action.size) ? { ...i, qty: action.qty } : i
      );
    }
    case 'remove':
      return state.filter((i) => !sameLine(i, action.productId, action.size));
    case 'clear':
      // Same array when already empty, so clearing an empty cart does not re-render.
      return state.length === 0 ? state : [];
    default:
      return state;
  }
}

interface CartContextValue {
  items: CartItem[];
  hydrated: boolean;
  count: number;
  subtotal: number;
  addItem: (item: CartItem) => void;
  updateQty: (productId: number, size: string | undefined, qty: number) => void;
  removeItem: (productId: number, size: string | undefined) => void;
  clear: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, dispatch] = useReducer(reducer, []);
  const [hydrated, setHydrated] = useReducer((_: boolean, next: boolean) => next, false);

  // Hydrate from localStorage on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      let stored: CartItem[] = [];
      if (raw) {
        const parsed = JSON.parse(raw) as CartItem[];
        if (Array.isArray(parsed)) stored = parsed;
      }
      // Carts saved while the product customizer existed may hold custom-design lines (no
      // product to buy any more); drop them.
      stored = stored.filter((i) => !(i as { customization?: unknown }).customization);
      if (stored.length) dispatch({ type: 'hydrate', items: stored });
    } catch {
      // ignore — start with empty cart
    }
    setHydrated(true);
  }, []);

  // Persist on change (skip before hydration to avoid overwriting stored state)
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore (quota exceeded, private mode, etc.)
    }
  }, [items, hydrated]);

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      hydrated,
      count: items.reduce((sum, i) => sum + i.qty, 0),
      subtotal: items.reduce((sum, i) => sum + i.qty * i.price, 0),
      addItem: (item) => {
        dispatch({ type: 'add', item });
      },
      updateQty: (productId, size, qty) => {
        dispatch({ type: 'updateQty', productId, size, qty });
      },
      removeItem: (productId, size) => {
        dispatch({ type: 'remove', productId, size });
      },
      clear: () => dispatch({ type: 'clear' }),
    }),
    [items, hydrated]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used inside <CartProvider>');
  }
  return ctx;
}
