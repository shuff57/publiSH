// Validation for what the admin forms send. The admin is trusted, but the API still
// checks shapes and limits so a bad request cannot store something the shop pages
// cannot render.
import { type Finish, type MenuStatus, type OptionNames, type Personalization, type SizeOption, type Stock } from './catalog-types';

export interface PieceInput {
  name: string;
  menuId: number | null;
  course: string;
  short: string;
  story: string;
  material: string;
  care: string;
  /** A drop store's line by the buy button and its quick facts (lib/storefront.ts). Missing: left as they are. */
  note?: string;
  quickFacts?: string[];
  price: number;
  /** The crossed-out price (lib/was-price.ts). Missing: left as it is; null: none. */
  wasPrice?: number | null;
  images: string[];
  finishes: Finish[];
  sizes: SizeOption[];
  /** Missing: the defaults (Finish, Size). */
  optionNames?: OptionNames;
  personalization: Personalization | null;
  stock: Stock;
  visible: boolean;
}

export interface MenuInput {
  title: string;
  slug: string;
  served: string;
  status: MenuStatus;
  accent: string;
  note: string;
  cover: string | null;
  courses: string[];
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const HEX = /^#[0-9a-f]{6}$/i;
// Uploaded images (R2 via /api/images or the public R2 domain) and the bundled placeholders.
export const IMAGE_URL = /^(\/(api\/images|placeholders|templates)\/[\w./-]+|https:\/\/[\w.-]+\/[\w./%-]+)$/;

class Invalid extends Error {}

function factList(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Invalid('Quick facts must be a list.');
  const facts = v.map((f) => text(f, 'Each quick fact', 80)).filter(Boolean);
  if (facts.length > 8) throw new Invalid('Keep it to 8 quick facts.');
  return facts;
}

function text(v: unknown, field: string, max: number, required = false): string {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new Invalid(`${field} must be text.`);
  const s = v.trim();
  if (required && !s) throw new Invalid(`${field} is required.`);
  if (s.length > max) throw new Invalid(`${field} can be at most ${max} characters.`);
  return s;
}

function money(v: unknown, field: string, { allowZero = true } = {}): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000) throw new Invalid(`${field} must be a price.`);
  if (!allowZero && n === 0) throw new Invalid(`${field} must be more than $0.`);
  return Math.round(n * 100) / 100;
}

function int(v: unknown, field: string, min: number, max: number): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new Invalid(`${field} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function list(v: unknown, field: string, max: number): unknown[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Invalid(`${field} must be a list.`);
  if (v.length > max) throw new Invalid(`${field} can have at most ${max} entries.`);
  return v;
}

function obj(v: unknown, field: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Invalid(`${field} is malformed.`);
  return v as Record<string, unknown>;
}

function stock(v: unknown): Stock {
  const s = obj(v, 'Stock');
  switch (s.kind) {
    case 'limited': {
      const total = int(s.total, 'Number made', 1, 10000);
      const remaining = int(s.remaining, 'Number remaining', 0, total);
      return { kind: 'limited', total, remaining };
    }
    case 'in-stock':
      return { kind: 'in-stock', qty: int(s.qty, 'Number on hand', 0, 10000) };
    case 'made-to-order':
      return { kind: 'made-to-order', leadDays: int(s.leadDays, 'Days to ship', 1, 120) };
    default:
      throw new Invalid('Pick how this piece is stocked.');
  }
}

function priceAndStock(b: Record<string, unknown>) {
  const price = money(b.price, 'Price', { allowZero: false });
  if (!price) throw new Invalid('Price must be at least $0.01.');
  return { price, stock: stock(b.stock) };
}

function previousSaleFields(body: unknown) {
  const previous = obj(body, 'Previous product');
  if (typeof previous.visible !== 'boolean') throw new Invalid('Check the product visibility.');
  return { price: money(previous.price, 'Previous price'), stock: stock(previous.stock), visible: previous.visible };
}

export function validatePreviousSaleFields(body: unknown) {
  try {
    return { ok: true, value: previousSaleFields(body) } as const;
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message } as const;
    throw e;
  }
}

export function validateQuickEdit(body: unknown) {
  try {
    const b = obj(body, 'Product');
    return { ok: true, value: priceAndStock(b), previous: previousSaleFields(b.previous) } as const;
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message } as const;
    throw e;
  }
}

export function validatePiece(body: unknown): Result<PieceInput> {
  try {
    const b = obj(body, 'Piece');
    const images = list(b.images, 'Photos', 12).map((u) => {
      if (typeof u !== 'string' || !IMAGE_URL.test(u)) throw new Invalid('A photo link is not valid. Upload it again.');
      return u;
    });
    const names = obj(b.optionNames ?? {}, 'Choice names');
    const optionNames = { first: text(names.first, 'Name of the first choice', 30), second: text(names.second, 'Name of the second choice', 30) };
    const first = optionNames.first || 'Finish';
    const finishes = list(b.finishes, 'Finishes', 12).map((f, i) => {
      const o = obj(f, `${first} ${i + 1}`);
      // A choice without a colour (a scent) has no swatch.
      const hex = text(o.hex, `${first} ${i + 1} color`, 7);
      if (hex && !HEX.test(hex)) throw new Invalid(`${first} ${i + 1} color is not a color.`);
      const priceDelta = money(o.priceDelta ?? 0, `${first} ${i + 1} extra price`);
      return { name: text(o.name, `${first} ${i + 1} name`, 40, true), hex, ...(priceDelta ? { priceDelta } : {}) };
    });
    if (new Set(finishes.map((f) => f.name.toLowerCase())).size !== finishes.length) throw new Invalid(`Two ${first.toLowerCase()} choices have the same name.`);
    const sizes = list(b.sizes, 'Sizes', 8).map((x, i) => {
      const o = obj(x, `Size ${i + 1}`);
      const note = text(o.note, `Size ${i + 1} note`, 30);
      return {
        label: text(o.label, `Size ${i + 1} name`, 30, true),
        ...(note ? { note } : {}),
        priceDelta: money(o.priceDelta ?? 0, `Size ${i + 1} extra price`),
      };
    });
    let personalization: Personalization | null = null;
    if (b.personalization) {
      const o = obj(b.personalization, 'Personalization');
      personalization = {
        label: text(o.label, 'Personalization label', 60, true),
        maxLength: int(o.maxLength, 'Personalization length', 1, 200),
        price: money(o.price ?? 0, 'Personalization price'),
        ...(o.required ? { required: true } : {}),
      };
    }
    const menuId = b.menuId == null || b.menuId === '' ? null : int(b.menuId, 'Menu', 1, 1e9);

    return {
      ok: true,
      value: {
        name: text(b.name, 'Name', 80, true),
        menuId,
        course: text(b.course, 'Course', 40),
        short: text(b.short, 'Short line', 120),
        story: text(b.story, 'About this piece', 2000),
        material: text(b.material, 'Material', 120),
        care: text(b.care, 'Care', 300),
        ...(b.note === undefined ? {} : { note: text(b.note, 'Short note', 80) }),
        ...(b.quickFacts === undefined ? {} : { quickFacts: factList(b.quickFacts) }),
        ...priceAndStock(b),
        ...(b.wasPrice === undefined ? {} : { wasPrice: b.wasPrice === null || b.wasPrice === '' ? null : money(b.wasPrice, 'Was price', { allowZero: false }) }),
        images,
        finishes,
        sizes,
        optionNames,
        personalization,
        visible: Boolean(b.visible),
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

export function validateMenu(body: unknown): Result<MenuInput> {
  try {
    const b = obj(body, 'Menu');
    const status = b.status;
    if (status !== 'draft' && status !== 'current' && status !== 'past') throw new Invalid('Pick a status for the menu.');
    const accent = text(b.accent, 'Accent color', 7, true);
    if (!HEX.test(accent)) throw new Invalid('Accent color is not a color.');
    const cover = b.cover == null || b.cover === '' ? null : text(b.cover, 'Cover photo', 500);
    if (cover && !IMAGE_URL.test(cover)) throw new Invalid('The cover photo link is not valid. Upload it again.');
    const courses = list(b.courses, 'Courses', 12).map((c, i) => text(c, `Course ${i + 1}`, 40, true));
    if (new Set(courses.map((c) => c.toLowerCase())).size !== courses.length) throw new Invalid('Two courses have the same name.');
    return {
      ok: true,
      value: {
        title: text(b.title, 'Title', 80, true),
        slug: text(b.slug, 'Link name', 60),
        served: text(b.served, 'Served', 80),
        status,
        accent,
        note: text(b.note, 'Note from the maker', 600),
        cover,
        courses,
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

export function validateSettings(body: unknown): Result<{
  shippingFlat: number;
  freeShippingOver: number | null;
  pickupEnabled: boolean;
  pickupNote: string;
  makerEmail: string | null;
  pickupDetails: string;
  salesCountMin: number;
}> {
  try {
    const b = obj(body, 'Settings');
    return {
      ok: true,
      value: {
        shippingFlat: money(b.shippingFlat, 'Shipping price'),
        freeShippingOver: b.freeShippingOver == null || b.freeShippingOver === '' ? null : money(b.freeShippingOver, 'Free shipping amount'),
        pickupEnabled: Boolean(b.pickupEnabled),
        pickupNote: text(b.pickupNote, 'Pickup note', 300),
        makerEmail: (() => {
          const e = text(b.makerEmail, 'Maker email', 254).toLowerCase();
          if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Invalid('Maker email is not an email address.');
          return e || null;
        })(),
        pickupDetails: text(b.pickupDetails, 'Pickup details', 1000),
        salesCountMin: b.salesCountMin == null || b.salesCountMin === '' ? 10 : int(b.salesCountMin, 'Show sales from', 0, 100000),
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

/** Admin → Custom: a private listing for one customer's custom print. */
export function validateListing(body: unknown): Result<{
  name: string;
  story: string;
  price: number;
  images: string[];
  forNote: string;
  expiresOn: string | null;
}> {
  try {
    const b = obj(body, 'Listing');
    const price = money(b.price, 'Price', { allowZero: false });
    if (price < 0.5) throw new Invalid('Price must be at least $0.50 (the card minimum).');
    const images = list(b.images, 'Photos', 8).map((u) => {
      if (typeof u !== 'string' || !IMAGE_URL.test(u)) throw new Invalid('A photo link is not valid. Upload it again.');
      return u;
    });
    let expiresOn: string | null = null;
    if (b.expiresOn != null && b.expiresOn !== '') {
      const d = text(b.expiresOn, 'Expiry date', 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new Invalid('Pick a valid expiry date.');
      expiresOn = d;
    }
    return {
      ok: true,
      value: {
        name: text(b.name, 'Title', 80, true),
        story: text(b.story, 'Description', 2000),
        price,
        images,
        forNote: text(b.forNote, 'Who it is for', 200),
        expiresOn,
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}
