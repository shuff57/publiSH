'use client';

import { productGroup } from '@/lib/shop-words';
import { useSite } from '@/components/SiteProvider';
import Tasks from './Tasks';
import Choices from './Choices';

import { SaveAccountCopy, useProductDraft, useProductCopies } from './NewProductDraft';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cleanPrice, piecePrice, suggestedPrice } from '@/lib/admin-price';
import { validatePiece, validateQuickEdit } from '@/lib/catalog-validate';
import { madeToOrderLine } from '@/lib/catalog-format';
import { MENU_STATE, productState } from '@/lib/product-state';
import StillNeeded from './StillNeeded';
import ProductAi from './ProductAi';
import GrammarButton from './GrammarButton';
import { ArrowLeft, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from './PhotoPicker';
import Stepper from './Stepper';
import { optionName, type Menu, type Piece, type Stock, type StockKind } from '@/lib/catalog-types';
import SeeOnSite from './SeeOnSite';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PieceForm.module.css';

// Common filament finishes offered as one-tap presets. The maker can add any other color.
const FINISH_PRESETS = [
  { name: 'Ivory', hex: '#E9E1D0' },
  { name: 'Frost white', hex: '#F3F4F1' },
  { name: 'Graphite', hex: '#3B3A38' },
  { name: 'Burnished bronze', hex: '#A9744A' },
  { name: 'Evergreen', hex: '#3F5E4C' },
  { name: 'Garnet', hex: '#7A2632' },
  { name: 'Silver', hex: '#A7A9AC' },
  { name: 'Gold', hex: '#C9A24A' },
];

const NEW_COURSE = '__new__';

interface Props {
  menus: Menu[];
  piece?: Piece;
  startWithPhotos?: boolean;
  quickEdit?: boolean;
  /** Come straight to how many there are ("Have more?" after a save). */
  startWithCount?: boolean;
  live?: boolean;
  children?: ReactNode;
  /** Menu to preselect for a new piece (from ?menu= on the list page). */
  defaultMenuId?: number | null;
  /** Ask AI credits this month, when the site's plan includes Ask AI. */
  aiCredits?: { left: number; limit: number } | null;
}

type SizeRow = { label: string; note: string; priceDelta: string };

/** The boxes that say what is wrong beside themselves, in screen order: the first one gets the cursor. */
const BOXES = {
  photo: 'pf-photo',
  name: 'pf-name',
  price: 'pf-price',
  count: 'pf-qty',
  days: 'pf-lead',
  menu: 'pf-menu',
  group: 'pf-group',
  total: 'pf-total',
} as const;
type Box = keyof typeof BOXES;
type Problems = Partial<Record<Box, string>>;
/** What the shop needs of a product, as the bar says it. */
const NEEDED: [Box, string][] = [['photo', 'photo'], ['name', 'name'], ['price', 'price'], ['count', 'how many'], ['days', 'days to make it'], ['menu', 'where it goes'], ['group', 'kind']];

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const whole = (s: string, min: number, max: number) => Number.isInteger(num(s)) && num(s) >= min && num(s) <= max;

/** Go to a box once it is on screen and says what it needs. */
function goTo(id: string) {
  requestAnimationFrame(() => {
    const box = document.getElementById(id);
    box?.scrollIntoView({ block: 'center' });
    box?.focus({ preventScroll: true });
  });
}

export default function PieceForm(props: Props) {
  const { backup } = useProductDraft();
  if (!props.piece && backup === 'loading') return <p role="status">Looking for what you typed last time…</p>;
  return <ProductFields {...props} />;
}

function ProductFields({ menus, piece, live = true, defaultMenuId, aiCredits, startWithPhotos = false, quickEdit = false, startWithCount = false, children }: Props) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const siteInfo = useSite();
  const group = productGroup(siteInfo);
  const drop = siteInfo.storefront === 'drop';
  const editing = Boolean(piece);
  const shown = piece?.visible === true;
  const [quick, setQuick] = useState(editing && quickEdit);
  const { draft, backup, remember, recordSave } = useProductDraft();
  const copies = useProductCopies();
  const [initial] = useState(() => (piece ? null : draft));
  const [initialMenu] = useState(() => {
    const id = initial ? Number(initial.menuId) || null : piece ? piece.menuId : (defaultMenuId ?? menus.find((m) => m.status === 'current')?.id ?? null);
    return menus.find((m) => m.id === id);
  });
  // Which collection is only a question when the answer isn't simply "the one in my shop".
  const [askMenu] = useState(menus.length > 0 && initialMenu?.status !== 'current');

  const [images, setImages] = useState<string[]>(initial?.images ?? piece?.images ?? []);
  const [name, setName] = useState(initial?.name ?? piece?.name ?? '');
  const [previousPrice, setPreviousPrice] = useState<string | null>(null);
  const [price, setPrice] = useState(initial?.price ?? (piece ? String(piece.price) : ''));
  const [was, setWas] = useState(initial?.was ?? (piece?.wasPrice ? String(piece.wasPrice) : ''));
  const [short, setShort] = useState(initial?.short ?? piece?.short ?? '');
  const [story, setStory] = useState(initial?.story ?? piece?.story ?? '');
  const [menuId, setMenuId] = useState<string>(initial?.menuId ?? (initialMenu ? String(initialMenu.id) : piece?.menuId ? String(piece.menuId) : ''));
  const [course, setCourse] = useState(initial?.course ?? piece?.course ?? '');
  const [newCourse, setNewCourse] = useState(initial?.newCourse ?? false);
  // Until a kind is chosen it goes at the end of the shop, under "More".
  const noGroup = !newCourse && !course;

  const s = piece?.stock;
  // Copies kept by earlier versions say "made to order, 7 days" whether or not the owner chose it: ask again.
  const kept = initial && (initial.stockAsked || initial.stockKind !== 'made-to-order') ? initial : null;
  const startKind = kept?.stockKind ?? s?.kind;
  const [made, setMade] = useState(startKind === 'made-to-order');
  const [limited, setLimited] = useState(startKind === 'limited');
  // A new one starts at 1, in plain sight: most things made by hand are. 0 on a hidden product is asked again: nobody said.
  const [counted, setCounted] = useState(false);
  const [count, setCount] = useState(kept ? (kept.stockKind === 'limited' ? kept.remaining || kept.total : kept.qty) || (kept.stockAsked || piece ? '' : '1')
    : s?.kind === 'limited' ? String(s.remaining) : s?.kind === 'in-stock' && (s.qty > 0 || shown) ? String(s.qty) : piece ? '' : '1');
  const [total, setTotal] = useState(kept?.stockKind === 'limited' ? kept.total : s?.kind === 'limited' ? String(s.total) : '');
  const [leadDays, setLeadDays] = useState(kept?.stockKind === 'made-to-order' ? kept.leadDays : s?.kind === 'made-to-order' ? String(s.leadDays) : '');

  // The first choice: its name (Finish, Scent...), shown as colour swatches or as named buttons, and
  // what each choice adds to the price.
  const [name1, setName1] = useState(initial?.name1 ?? piece?.optionNames.first ?? '');
  const [name2, setName2] = useState(initial?.name2 ?? piece?.optionNames.second ?? '');
  const [finishes, setFinishes] = useState<{ name: string; hex: string; priceDelta: string }[]>(
    initial?.finishes ?? (piece?.finishes ?? []).map((f) => ({ name: f.name, hex: f.hex, priceDelta: f.priceDelta ? String(f.priceDelta) : '' }))
  );
  const [swatches, setSwatches] = useState(initial?.swatches ?? (piece?.finishes.length ? piece.finishes.every((f) => f.hex) : true));
  const [changedSwatchMode, setChangedSwatchMode] = useState(false);
  function chooseSwatchMode(enabled: boolean) {
    setChangedSwatchMode(true);
    setSwatches(enabled);
  }
  const namedChoice = Boolean(name1.trim() || finishes.length);
  const first = optionName({ first: name1, second: name2 }, 1);
  const second = optionName({ first: name1, second: name2 }, 2);
  const [sizes, setSizes] = useState<SizeRow[]>(
    initial?.sizes ?? (piece?.sizes ?? []).map((x) => ({ label: x.label, note: x.note ?? '', priceDelta: x.priceDelta ? String(x.priceDelta) : '' }))
  );
  const p = piece?.personalization;
  const [persoOn, setPersoOn] = useState(initial?.persoOn ?? Boolean(p));
  const [persoLabel, setPersoLabel] = useState(initial?.persoLabel ?? p?.label ?? 'Name');
  const [persoMax, setPersoMax] = useState(initial?.persoMax ?? String(p?.maxLength ?? 12));
  const [persoPrice, setPersoPrice] = useState(initial?.persoPrice ?? (p?.price ? String(p.price) : ''));
  const [persoRequired, setPersoRequired] = useState(initial?.persoRequired ?? p?.required ?? false);

  const [material, setMaterial] = useState(initial?.material ?? piece?.material ?? '');
  const [care, setCare] = useState(initial?.care ?? piece?.care ?? '');
  const [note, setNote] = useState(initial?.note ?? piece?.note ?? '');
  const [facts, setFacts] = useState(initial?.facts ?? (piece?.quickFacts ?? []).join('\n'));
  const [more, setMore] = useState(false);
  const [extra, setExtra] = useState(-1);
  const [offerChoice, setOfferChoice] = useState(initial?.offerChoice ?? (finishes.length > 0 || !!name1));

  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  /** The owner is answering these boxes: take back what was said about them. */
  function answer(...boxes: Box[]) {
    setStatus(null);
    setProblems((old) => (boxes.some((box) => old[box]) ? { ...old, ...Object.fromEntries(boxes.map((box) => [box, undefined])) } : old));
  }

  const stockKind: StockKind = made ? 'made-to-order' : limited ? 'limited' : 'in-stock';
  const working = useMemo(
    () => ({
      images,
      name,
      price,
      // Left out while empty, so a copy kept before there was such a box still counts as the same.
      ...(was ? { was } : {}),
      short,
      story,
      menuId,
      course,
      newCourse,
      noGroup,
      stockKind,
      stockAsked: true,
      total,
      remaining: count,
      qty: count,
      leadDays,
      name1,
      name2,
      finishes,
      swatches,
      sizes,
      persoOn,
      persoLabel,
      persoMax,
      persoPrice,
      persoRequired,
      material,
      care,
      ...(drop ? { note, facts } : {}),
      offerChoice,
    }),
    [images, name, price, was, short, story, menuId, course, newCourse, noGroup, stockKind, total, count, leadDays, name1, name2, finishes,
      swatches, sizes, persoOn, persoLabel, persoMax, persoPrice, persoRequired, material, care, drop, note, facts, offerChoice]
  );
  const formValues = JSON.stringify({ ...working, changedSwatchMode });
  const [baseline, setBaseline] = useState(formValues);
  const dirty = formValues !== baseline;
  useEffect(() => {
    if (!dirty || (!editing && backup === 'stored')) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [backup, dirty, editing]);

  const [empty] = useState(() => JSON.stringify(working));
  useEffect(() => {
    if (!editing && !saving) remember(initial || JSON.stringify(working) !== empty ? working : null);
  }, [editing, saving, remember, working, initial, empty]);

  const menu = menus.find((m) => String(m.id) === menuId);
  // The group is asked on the first screen only when this collection has groups. Otherwise it is an extra.
  const hasGroups = !!menu && (menu.courses.length > 0 || (!!piece?.course && piece.menuId === menu.id));
  const courseChoices = useMemo(() => {
    const list = [...(menu?.courses ?? [])];
    for (const known of [piece?.menuId === menu?.id ? piece?.course : '', newCourse ? '' : course]) if (known && !list.includes(known)) list.push(known);
    return list;
  }, [menu, piece, course, newCourse]);

  const amount = piecePrice(price);
  const stock: Stock = made
    ? { kind: 'made-to-order', leadDays: num(leadDays) }
    : limited
      ? { kind: 'limited', total: total.trim() ? num(total) : num(count), remaining: count.trim() ? num(count) : num(total) }
      : { kind: 'in-stock', qty: num(count) };
  const quickUnchanged = quick && amount === piece?.price && JSON.stringify(stock) === JSON.stringify(s);

  const previous = piece && { price: piece.price, stock: piece.stock, visible: piece.visible };
  const saleFields = { price: amount, stock, previous };
  function body(visible: boolean) {
    return {
      ...saleFields,
      wasPrice: was.trim() ? piecePrice(was) : null,
      // Nothing said yet about how many: kept as none, and asked before customers see it.
      stock: !visible && !made && !count.trim() && !(limited && total.trim()) ? { kind: 'in-stock', qty: 0 } : stock,
      name,
      short,
      story,
      menuId: menu?.id ?? null,
      // A kind typed again in other letters is the one that is there.
      course: menu?.courses.find((c) => c.toLowerCase() === course.trim().toLowerCase()) ?? course.trim(),
      images,
      optionNames: { first: name1.trim(), second: name2.trim() },
      finishes: finishes
        .filter((f) => f.name.trim())
        .map((f) => ({
          name: f.name,
          hex: swatches ? f.hex || '#A9744A' : (editing && !changedSwatchMode ? f.hex : ''),
          priceDelta: f.priceDelta.trim() ? Number(f.priceDelta) : 0,
        })),
      sizes: sizes
        .filter((x) => x.label.trim())
        .map((x) => ({ label: x.label, note: x.note, priceDelta: x.priceDelta.trim() ? Number(x.priceDelta) : 0 })),
      personalization: persoOn
        ? { label: persoLabel, maxLength: num(persoMax), price: persoPrice.trim() ? Number(persoPrice) : 0, required: persoRequired }
        : null,
      material,
      care,
      ...(drop ? { note, quickFacts: facts.split('\n').map((f) => f.trim()).filter(Boolean) } : {}),
      visible,
      // The shop has no collection at all: the server makes the first one, so customers really see this.
      ...(visible && !shown && !menus.length ? { intoShop: true } : {}),
    };
  }

  const correction = suggestedPrice(price);
  const priceValid = amount > 0 && amount <= 100000;
  const priceProblem = !price.trim() ? 'Type a price'
    : correction ? 'Did you mean $' + correction + '?'
    : Number.isNaN(amount) ? (price.length <= 16 ? '“' + price + '” isn’t a price. ' : '') + 'Type it like 14 or 14.50.'
    : 'Type a price from $0.01 to $100,000.';

  /** What is still missing, said beside each box. Saving for later asks for less than putting it in the shop. */
  function findProblems(visible: boolean): Problems {
    const found: Problems = {};
    if (!quick && visible && !images.length) found.photo = 'Add a photo, so customers can see it.';
    if (!quick && !name.trim()) found.name = 'Type a name';
    if (!priceValid) found.price = priceProblem;
    if (made) {
      if (!whole(leadDays, 1, 120)) found.days = leadDays.trim() ? 'Type a whole number of days, from 1 to 120.' : 'Type how many days it takes you.';
    } else if (count.trim() ? !whole(count, 0, 10000) : visible || quick)
      found.count = count.trim() ? 'Type a whole number, like 12.' : 'Type how many you have, or tick “I make it after someone asks for it”.';
    if (limited && !made && total.trim() && !whole(total, Math.max(1, num(count) || 1), 10000))
      found.total = 'Type a whole number that isn’t less than how many you have left.';
    if (!quick && visible) {
      if (menus.length && !menu && !shown) found.menu = `Choose a ${group.noun}`;
      if (hasGroups && newCourse && !course.trim()) found.group = 'Type what you call it, like Gifts. Or press “Choose none”.';
    }
    return found;
  }

  // Come back to the box that needs fixing, or to the photo when that is what was asked for.
  useEffect(() => {
    if (startWithPhotos) goTo(BOXES.photo);
    else if (startWithCount) goTo(BOXES.count);
    else if (initial?.price.trim() && !(piecePrice(initial.price) > 0 && piecePrice(initial.price) <= 100000)) goTo(BOXES.price);
  }, [initial, startWithPhotos, startWithCount]);

  async function save(visible: boolean) {
    if (quickUnchanged || saving) return;
    if (form.current?.querySelector('[data-uploading]')) {
      setStatus({ tone: 'error', text: 'Your photo is still being added. Wait a moment, then press the button again.' });
      return;
    }
    const found = findProblems(visible);
    setProblems(found);
    const missing = (Object.keys(BOXES) as Box[]).filter((box) => found[box]);
    if (missing.length) {
      setStatus({ tone: 'error', text: missing.length === 1 ? 'One more thing: ' + found[missing[0]] : missing.length + ' things still need you. Look for the red words.' });
      if (!quick && (found.total || (found.menu && !askMenu))) setMore(true);
      goTo(missing[0] === 'group' && newCourse ? 'pf-newgroup' : BOXES[missing[0]]);
      return;
    }
    const payload = quick ? saleFields : body(visible);
    const check = quick ? validateQuickEdit(payload) : validatePiece(payload);
    if (!check.ok) {
      // Only the parts under More choices can still be wrong here.
      const error = check.error;
      setMore(true);
      setExtra(/Size|second choice/.test(error) ? 1 : /Personalization|Material|Care/.test(error) ? 2 : /choice|color|extra price|name/.test(error) ? 0 : -1);
      setStatus({ tone: 'error', text: error });
      const fields: Record<string, string> = {
        'Was price': 'pf-was',
        'Personalization label': 'pf-plabel',
        'Personalization length': 'pf-pmax',
        'Personalization price': 'pf-pprice',
        'Short note': 'pf-note',
        'Each quick fact': 'pf-facts',
        'Keep it to': 'pf-facts',
      };
      goTo(Object.entries(fields).find(([prefix]) => error.startsWith(prefix))?.[1] ?? 'pf-more');
      return;
    }
    setSaving(true);
    setStatus({ tone: 'info', text: 'Saving…' });
    // With no connection nothing leaves. One that drops on the way is different: a new product may already be there.
    const offline = navigator.onLine === false;
    try {
      const res = await fetch(editing ? `/api/admin/pieces/${piece!.id}` : '/api/admin/pieces', {
        method: quick ? 'PATCH' : editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { success: boolean; error?: string; data?: { id?: number; slug?: string; inShop?: boolean } };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      const productId = piece?.id ?? json.data?.id;
      if (productId)
        recordSave({
          id: productId,
          name: name.trim(),
          slug: json.data?.slug ?? piece?.slug,
          visible,
          inShop: json.data?.inShop ?? (visible && menu?.status === 'current'),
          what: visible ? (shown ? 'changed' : 'new') : shown ? 'hidden' : 'new',
          needsPhoto: !images.length,
          menuId: menu?.id ?? null,
          have: made ? undefined : num(count),
          live,
        });
      if (!editing) remember(null);
      setPreviousPrice(null);
      setBaseline(formValues);
      setStatus({ tone: 'info', text: 'Saved.' });
      router.push('/admin/pieces');
      router.refresh();
    } catch (err) {
      // The browser's own words for a lost connection or a broken answer help nobody.
      const own = err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError);
      setStatus({ tone: 'error', text: own ? err.message : !offline && !editing ? 'We could not check that it was saved. Look in Products before you press the button again. What you typed is still here.' : 'It wasn’t saved. Check your internet, then press the button again. What you typed is still here.' });
      setSaving(false);
    }
  }

  async function remove() {
    if (!piece || !window.confirm(`Delete "${piece.name}"? It leaves your shop for good. Past orders keep their record of it.`)) return;
    setSaving(true);
    const res = await fetch(`/api/admin/pieces/${piece.id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) {
      recordSave(null);
      setBaseline(formValues);
      router.push('/admin/pieces');
      router.refresh();
    } else {
      setSaving(false);
      setStatus({ tone: 'error', text: 'It wasn’t deleted. Try again.' });
    }
  }

  const addFinish = (f: { name: string; hex: string } = { name: '', hex: '#A9744A' }) =>
    setFinishes((list) => (f.name && list.some((x) => x.name === f.name) ? list : [...list, { ...f, priceDelta: '' }]));

  /** What a box needs, under it, and the ties that let a screen reader say it with the box. */
  const problemId = (box: Box) => BOXES[box] + '-problem';
  const says = (box: Box) => ({ 'aria-invalid': problems[box] ? true : undefined, 'aria-describedby': problems[box] ? problemId(box) : undefined });
  const problem = (box: Box) => problems[box] && <span className={ui.fieldError} id={problemId(box)}>{problems[box]}</span>;

  const priceField = (
    <div className={ui.field}>
      <label htmlFor="pf-price" className={ui.label}>
        Price
      </label>
      <div className={ui.money}>
        <input
          id="pf-price"
          {...says('price')}
          onBlur={() => {
            setPrice(cleanPrice);
            if (correction) setProblems((old) => ({ ...old, price: priceProblem }));
          }}
          className={ui.input}
          inputMode="decimal"
          autoComplete="off"
          value={price}
          onChange={(e) => { setPreviousPrice(null); setPrice(e.target.value); answer('price'); }}
        />
      </div>
      {problem('price')}
      {siteInfo.orderBy && !quick && !shown && <p className={ui.help}>People write to you to buy it. You say how to pay.</p>}
      {problems.price && correction && (
        <button type="button" className={ui.secondary} onClick={() => {
          setPreviousPrice(price);
          setPrice(correction);
          answer('price');
          document.getElementById('pf-price')?.focus({ preventScroll: true });
        }}>Use ${correction}</button>
      )}
      {previousPrice !== null && !saving && (
        <button type="button" className={ui.priceUndo} onClick={() => {
          setPrice(previousPrice);
          setPreviousPrice(null);
          document.getElementById('pf-price')?.focus({ preventScroll: true });
        }}>Undo price change</button>
      )}
    </div>
  );
  // The number that is there at first is a guess: say so until they have looked at it.
  const setQty = (n: string) => { setCount(n); setCounted(true); answer('count', 'total'); };
  const stockField = (
    <fieldset className={styles.ask}>
      <legend className={ui.label}>How many do you have?</legend>
      {!made && <>
        <Stepper id="pf-qty" aria-label="How many do you have?" {...says('count')} max={10000} value={count} onChange={setQty} />
        <p className="sr-only" role="status">{counted && count ? `You have ${count}` : ''}</p>
        {problem('count')}
        {num(count) === 0 ? <p className={ui.help}>With 0, customers see “Sold out”.</p>
          : !editing && !counted && num(count) === 1 && <p className={ui.help}>Have more than 1? Press + or type how many.</p>}
      </>}
      <label className={styles.tick}>
        <input id="pf-made" type="checkbox" checked={made} onChange={(e) => { setMade(e.target.checked); answer('count', 'days', 'total'); }} />
        I make it after someone asks for it
      </label>
      {made && (
        <div className={ui.field}>
          <label htmlFor="pf-lead" className={ui.label}>How many days until you can send it?</label>
          <input id="pf-lead" {...says('days')} className={ui.input + ' ' + styles.number} inputMode="numeric" autoComplete="off"
            value={leadDays} onChange={(e) => { setLeadDays(e.target.value); answer('days'); }} />
          {problem('days')}
          {whole(leadDays, 1, 120) && <p className={ui.help}>Customers see: {madeToOrderLine(Number(leadDays))}</p>}
        </div>
      )}
    </fieldset>
  );
  const batchField = !made && (
    <div className={ui.field}>
      <label className={styles.tick}>
        <input id="pf-limited" type="checkbox" checked={limited} onChange={(e) => { setLimited(e.target.checked); answer('total'); }} />
        I won’t make any more of these
      </label>
      {limited && <>
        <label htmlFor="pf-total" className={ui.label}>How many did you make in all?</label>
        <input id="pf-total" {...says('total')} className={ui.input + ' ' + styles.number} inputMode="numeric" autoComplete="off" placeholder={count}
          value={total} onChange={(e) => { setTotal(e.target.value); answer('total'); }} />
        {problem('total')}
        <p className={ui.help}>Customers see how many were made and how many are left.</p>
      </>}
    </div>
  );
  const menuField = menus.length > 0 && (
    <div className={ui.field}>
      <label htmlFor="pf-menu" className={ui.label}>Which {group.noun} is it in?</label>
      <select id="pf-menu" {...says('menu')} className={ui.select} value={menuId} onChange={(e) => {
        setMenuId(e.target.value);
        setCourse('');
        setNewCourse(false);
        answer('menu', 'group');
      }}>
        <option value="">{askMenu && !shown ? `Choose a ${group.noun}` : `No ${group.noun}`}</option>
        {menus.map((m) => <option key={m.id} value={m.id}>{m.title} · {MENU_STATE[m.status].toLowerCase()}</option>)}
      </select>
      {problem('menu')}
      {menu && menu.status !== 'current' && <p className={ui.help}>{menu.status === 'past'
        ? `${menu.title} has ended, so customers can’t buy this now.`
        : `${menu.title} isn’t in your shop yet. Customers will see this when it is.`}</p>}
    </div>
  );
  const newGroupField = (label: string) => (
    <div className={ui.field}>
      <label htmlFor="pf-newgroup" className={ui.label}>{label}</label>
      <input id="pf-newgroup" className={ui.input} value={course} maxLength={40} autoComplete="off" aria-invalid={problems.group && newCourse ? true : undefined}
        aria-describedby={problems.group && newCourse ? problemId('group') : undefined}
        onChange={(e) => { setCourse(e.target.value); answer('group'); }} />
      {newCourse && problem('group')}
    </div>
  );
  // The kinds there are, all in sight and none chosen: nothing here has to be answered or worked out.
  const groupField = (
    <div className={styles.pair}>
      <fieldset id="pf-group" className={styles.ask}>
        <legend className={ui.label}>What kind of thing is it?</legend>
        <p className={ui.help}>It shows next to the others of its kind. You can skip this. Then it goes at the end of your shop.</p>
        <div className={styles.places}>
          {[...courseChoices.map((c) => [c, c]), [NEW_COURSE, 'Something else']].map(([value, words]) => (
            <label key={value}>
              <input type="radio" name="pf-group" value={value} checked={value === NEW_COURSE ? newCourse : !newCourse && course === value} onChange={(e) => {
                setNewCourse(value === NEW_COURSE);
                setCourse(value === NEW_COURSE ? '' : value);
                answer('group');
                // Pressed: on to its name. Reached with the arrow keys (no press, detail 0): they stay in the list.
                if (value === NEW_COURSE && (e.nativeEvent as MouseEvent).detail) goTo('pf-newgroup');
              }} />
              <span>{words}</span>
            </label>
          ))}
          {!noGroup && (
            <button type="button" className={ui.ghost} onClick={() => {
              setNewCourse(false);
              setCourse('');
              answer('group');
              document.querySelector<HTMLInputElement>('#pf-group input')?.focus({ preventScroll: true });
            }}>Choose none</button>
          )}
        </div>
      </fieldset>
      {newCourse && newGroupField('What do you call it?')}
    </div>
  );

  // Where the unfinished product is kept, in one line, and what the shop still needs before it can go in.
  const asked = editing || !draft ? {} : findProblems(true);
  const keeping = editing || !draft ? null
    : copies?.conflict ? 'You also changed this on another device. Press the button under More choices to keep both.'
    : draft.source && copies?.error ? copies.error
    : backup === 'memory' ? 'Not saved yet. Save it before you leave this page.'
    : <><StillNeeded items={NEEDED.filter(([box]) => asked[box]).map(([box, says]) => ({ says, box: box === 'group' && newCourse ? 'pf-newgroup' : BOXES[box] }))} otherwise="Not in your shop yet." /></>;
  const state = piece && productState(piece.visible, menus.find((m) => m.id === piece.menuId)?.status, group.noun);
  const seeIt = shown && menus.some((m) => m.id === piece!.menuId && m.status !== 'draft');

  return (
    <>
    <form ref={form} className={styles.form} data-product-form="" data-new={!editing || undefined} noValidate onSubmit={(e) => { e.preventDefault(); void save(!quick || shown); }}
      onKeyDown={(e) => {
        // Enter in a box must not put an unfinished product in front of customers.
        if (e.key === 'Enter' && !shown && !quick && e.target instanceof HTMLInputElement) e.preventDefault();
      }}>
      <div className={styles.body} inert={saving}>
        <div>
          <Link href="/admin/pieces" className={ui.back}>
            <ArrowLeft size={14} aria-hidden="true" /> Products
          </Link>
          {quick && <strong className={ui.quickHeading}>Price and how many</strong>}
          <h1 className={ui.title}>{editing ? piece!.name : 'Add a product'}</h1>
          {initial && <p role="status" className={ui.sub}>We kept what you typed.</p>}
          {state && !quick && <p className={styles.state} data-on={state.inShop || undefined}>
            {state.text}{state.inShop && !live && '. Customers will see it when your shop opens.'}
            {seeIt && <> <SeeOnSite href={`/piece/${piece!.slug}`} to="this product">See it on my site</SeeOnSite></>}
          </p>}
        </div>

        {quick ? <>
          {priceField}
          {stockField}
          {batchField}
        </> : <>
          <div className={ui.field}>
            <span className={ui.label}>Photo</span>
            <PhotoPicker
              tile={{ id: BOXES.photo, describedBy: problems.photo ? problemId('photo') : undefined }}
              value={images}
              onChange={(urls) => {
                setImages(urls);
                answer('photo');
              }}
              folder={name || 'piece'}
            />
            {problem('photo')}
          </div>
          <div className={styles.pair}>
            <div className={ui.field}>
              <label htmlFor="pf-name" className={ui.label}>
                Name
              </label>
              <input id="pf-name" {...says('name')} className={ui.input} value={name} maxLength={80} autoComplete="off"
                onChange={(e) => { setName(e.target.value); answer('name'); }} />
              {problem('name')}
            </div>
            {priceField}
          </div>
          {/* Beside the price and not further down: a number nobody looked at would stand in the shop as "1 left". */}
          {stockField}
          <div className={ui.field}>
            <label htmlFor="pf-story" className={ui.label}>
              A few words about it <span className={ui.optional}>(you can leave this empty)</span>
            </label>
            <textarea id="pf-story" className={ui.textarea + ' ' + styles.words} value={story} onChange={(e) => setStory(e.target.value)} maxLength={2000} />
          </div>
          {askMenu && menuField}
          {hasGroups && groupField}

          <details id="pf-more" tabIndex={-1} className={styles.more} open={more} onToggle={(e) => { if (e.target === e.currentTarget) setMore(e.currentTarget.open); }}>
            <summary className={styles.moreSummary}>
              <span className={styles.moreTitle}>More choices</span>
              <span className={styles.moreHint}>Colors, sizes, how to look after it</span>
            </summary>
            <div className={styles.moreBody}>
          <Tasks label="Extra options" names={[
              offerChoice ? first : 'Let buyers pick a color or scent',
              sizes.length || name2.trim() ? second : 'Let buyers pick a size',
              'A name on it, what it is made of, how to look after it',
            ]}
            notes={[
              offerChoice ? finishes.map(f => f.name.trim()).filter(Boolean).join(', ') || 'Not set' : 'Off',
              sizes.map(s => s.label.trim()).filter(Boolean).join(', ') || 'Not set',
              [persoOn && 'Name or words on it', material.trim() && 'What it is made of', care.trim() && 'How to look after it'].filter(Boolean).join(' · ') || 'Not set',
            ]}
            active={extra} onChange={setExtra} drillIn>
            <section className={ui.section} aria-labelledby="sec-finishes">
              <h2 id="sec-finishes" className={ui.sectionTitle}>
                {offerChoice ? first : 'Give buyers a choice'}
              </h2>
              {!offerChoice ? (
                <>
                  <p className={ui.sectionHelp}>Offer finishes, colors or scents. Skip this if everyone gets the same product.</p>
                  <button type="button" className={ui.secondary} onClick={() => setOfferChoice(true)}>
                    <Plus /> Add a buyer choice
                  </button>
                </>
              ) : (
                <>
                  <div className={ui.two}>
                    <div className={ui.field}>
                      <label htmlFor="pf-name1" className={ui.label}>
                        Name of choice
                      </label>
                      <input
                        id="pf-name1"
                        className={ui.input}
                        value={name1}
                        maxLength={30}
                        placeholder="Finish"
                        autoComplete="off"
                        onChange={(e) => setName1(e.target.value)}
                      />
                    </div>
                    {namedChoice && (
                      <div className={ui.field}>
                        <span className={ui.label} id="pf-show">
                          Shown as
                        </span>
                        <div className={ui.segmented} role="radiogroup" aria-labelledby="pf-show">
                          <label className={ui.segment}>
                            <input type="radio" name="pf-show" checked={swatches} onChange={() => chooseSwatchMode(true)} />
                            <span>Color dots</span>
                          </label>
                          <label className={ui.segment}>
                            <input type="radio" name="pf-show" checked={!swatches} onChange={() => chooseSwatchMode(false)} />
                            <span>Names</span>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                  {finishes.length > 0 && (
                    <Choices className={ui.optionRows} noun="options" followAdds>
                      {finishes.map((f, i) => (
                        <div key={i} className={`${ui.optionRow} ${ui.optionRowChoice}`} data-swatch={swatches || undefined}>
                          {swatches && (
                            <input
                              type="color"
                              className={ui.colorInput}
                              value={f.hex || '#A9744A'}
                              aria-label={`${first} ${i + 1} color`}
                              onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))}
                            />
                          )}
                          <input
                            className={ui.input}
                            value={f.name}
                            placeholder={`${first} name`}
                            aria-label={`${first} ${i + 1} name`}
                            maxLength={40}
                            onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                          />
                          <div className={ui.money}>
                            <input
                              className={ui.input}
                              value={f.priceDelta}
                              placeholder="+0"
                              inputMode="decimal"
                              aria-label={`${first} ${i + 1} extra price`}
                              onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, priceDelta: e.target.value } : x)))}
                            />
                          </div>
                          <button
                            type="button"
                            className={ui.iconBtn}
                            aria-label={`Remove ${first.toLowerCase()} ${i + 1}`}
                            onClick={() => setFinishes((l) => l.filter((_, j) => j !== i))}
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ))}
                    </Choices>
                  )}
                  {namedChoice ? (
                    <>
                      <Choices className={ui.presets} noun="colors">
                        {swatches &&
                          FINISH_PRESETS.map((f) => (
                            <button
                              key={f.name}
                              type="button"
                              className={ui.preset}
                              aria-pressed={finishes.some((x) => x.name === f.name)}
                              onClick={() => addFinish(f)}
                            >
                              <i style={{ background: f.hex }} /> {f.name}
                            </button>
                          ))}
                        <button type="button" className={ui.preset} onClick={() => addFinish(swatches ? undefined : { name: '', hex: '' })}>
                          <Plus size={14} /> {swatches ? 'Other' : `Add a ${first.toLowerCase()}`}
                        </button>
                      </Choices>
                      <p className={ui.help}>Leave the extra price empty to charge the regular price.</p>
                    </>
                  ) : (
                    <p className={ui.help}>Name the choice to add options.</p>
                  )}
                </>
              )}
            </section>
            <section className={ui.section} aria-labelledby="sec-sizes">
              <h2 id="sec-sizes" className={ui.sectionTitle}>
                Second choice: {second} <span className={ui.optional}>optional</span>
              </h2>
              <p className={ui.sectionHelp}>Leave empty when there is only one. The first one is selected by default.</p>
              <div className={ui.field}>
                <label htmlFor="pf-name2" className={ui.label}>
                  Called
                </label>
                <input
                  id="pf-name2"
                  className={ui.input}
                  value={name2}
                  maxLength={30}
                  placeholder="Size"
                  autoComplete="off"
                  onChange={(e) => setName2(e.target.value)}
                />
              </div>
              {sizes.length > 0 && (
                <Choices className={ui.optionRows} noun="options" followAdds>
                  {sizes.map((x, i) => (
                    <div key={i} className={`${ui.optionRow} ${ui.optionRowSize}`}>
                      <input
                        className={ui.input}
                        value={x.label}
                        placeholder="Name, e.g. Large"
                        aria-label={`${second} ${i + 1} name`}
                        maxLength={30}
                        onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))}
                      />
                      <input
                        className={ui.input}
                        value={x.note}
                        placeholder="e.g. 11 cm"
                        aria-label={`${second} ${i + 1} note`}
                        maxLength={30}
                        onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))}
                      />
                      <div className={ui.money}>
                        <input
                          className={ui.input}
                          value={x.priceDelta}
                          placeholder="+0"
                          inputMode="decimal"
                          aria-label={`${second} ${i + 1} extra price`}
                          onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, priceDelta: e.target.value } : y)))}
                        />
                      </div>
                      <button
                        type="button"
                        className={ui.iconBtn}
                        aria-label={`Remove ${second.toLowerCase()} ${i + 1}`}
                        onClick={() => setSizes((l) => l.filter((_, j) => j !== i))}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </Choices>
              )}
              <div>
                <button type="button" className={ui.secondary} onClick={() => setSizes((l) => [...l, { label: '', note: '', priceDelta: '' }])}>
                  <Plus size={14} aria-hidden="true" /> Add a {second.toLowerCase()}
                </button>
              </div>
            </section>
            <>
              <section className={ui.section} aria-labelledby="sec-perso">
                <label className={ui.toggle}>
                  <span className={ui.toggleText}>
                    <span id="sec-perso" className={ui.sectionTitle}>
                      Put a name or words on it
                    </span>
                    <small>The buyer types what it should say.</small>
                  </span>
                  <span className={ui.switch}>
                    <input type="checkbox" checked={persoOn} onChange={(e) => setPersoOn(e.target.checked)} />
                    <span />
                  </span>
                </label>
                {persoOn && (
                  <>
                    <div className={ui.field}>
                      <label htmlFor="pf-plabel" className={ui.label}>
                        What the buyer types
                      </label>
                      <input
                        id="pf-plabel"
                        className={ui.input}
                        value={persoLabel}
                        onChange={(e) => setPersoLabel(e.target.value)}
                        maxLength={60}
                        placeholder="Name on the band"
                      />
                    </div>
                    <div className={ui.two}>
                      <div className={ui.field}>
                        <label htmlFor="pf-pmax" className={ui.label}>
                          Most letters
                        </label>
                        <input id="pf-pmax" className={ui.input} inputMode="numeric" value={persoMax} onChange={(e) => setPersoMax(e.target.value)} />
                      </div>
                      <div className={ui.field}>
                        <label htmlFor="pf-pprice" className={ui.label}>
                          Extra charge
                        </label>
                        <div className={ui.money}>
                          <input
                            id="pf-pprice"
                            className={ui.input}
                            inputMode="decimal"
                            value={persoPrice}
                            placeholder="0"
                            onChange={(e) => setPersoPrice(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>
                    <label className={ui.toggle}>
                      <span className={ui.toggleText}>
                        Required<small>The buyer can’t buy it without typing something.</small>
                      </span>
                      <span className={ui.switch}>
                        <input type="checkbox" checked={persoRequired} onChange={(e) => setPersoRequired(e.target.checked)} />
                        <span />
                      </span>
                    </label>
                  </>
                )}
              </section>
              <section className={ui.section} aria-labelledby="sec-details">
                <h2 id="sec-details" className={ui.sectionTitle}>
                  What it is made of, and how to look after it <span className={ui.optional}>optional</span>
                </h2>
                <div className={ui.field}>
                  <label htmlFor="pf-material" className={ui.label}>
                    What is it made of?
                  </label>
                  <input
                    id="pf-material"
                    className={ui.input}
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    maxLength={120}
                    placeholder="Soy wax and cotton"
                  />
                </div>
                <div className={ui.field}>
                  <label htmlFor="pf-care" className={ui.label}>
                    How do people look after it?
                  </label>
                  <input
                    id="pf-care"
                    className={ui.input}
                    value={care}
                    onChange={(e) => setCare(e.target.value)}
                    maxLength={300}
                    placeholder="Keep it out of the sun"
                  />
                </div>
              </section>
            </>
          </Tasks>
              {!askMenu && menuField}
              {menu && !hasGroups && newGroupField('What kind of thing is it? (you can leave this empty)')}
              {batchField}
              <div className={ui.field}>
                <label htmlFor="pf-was" className={ui.label}>
                  “Was” price <span className={ui.optional}>(you can leave this empty)</span>
                </label>
                <div className={ui.money}>
                  <input id="pf-was" className={ui.input} inputMode="decimal" autoComplete="off" aria-describedby="pf-was-help" value={was}
                    onBlur={() => setWas(cleanPrice)} onChange={(e) => { setWas(e.target.value); setStatus(null); }} />
                </div>
                <p id="pf-was-help" className={ui.help}>
                  A higher price you really sold it at. It shows crossed out beside the price, and changes nothing people pay.
                  {piecePrice(was) > 0 && amount > 0 && piecePrice(was) <= amount && <strong> It isn’t higher than the price now, so people won’t see it.</strong>}
                </p>
              </div>
              <div className={ui.field}>
                <label htmlFor="pf-short" className={ui.label}>
                  One line under its name <span className={ui.optional}>(you can leave this empty)</span>
                </label>
                <input id="pf-short" className={ui.input} value={short} onChange={(e) => setShort(e.target.value)} maxLength={120} />
              </div>
              {drop && (
                <>
                  <div className={ui.field}>
                    <label htmlFor="pf-note" className={ui.label}>
                      Short note <span className={ui.optional}>(optional)</span>
                    </label>
                    <input id="pf-note" className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Only a few left!" />
                    <p className={ui.help}>Shown by the buy button.</p>
                  </div>
                  <div className={ui.field}>
                    <label htmlFor="pf-facts" className={ui.label}>
                      Quick facts <span className={ui.optional}>(optional)</span>
                    </label>
                    <textarea id="pf-facts" className={ui.textarea} value={facts} onChange={(e) => setFacts(e.target.value)} maxLength={700} placeholder={'True vintage sourced\nAvailable in 2XL'} />
                    <p className={ui.help}>One per line, up to 8. Shown on the product and on the back of its card.</p>
                  </div>
                </>
              )}
              {aiCredits && <section className={ui.field} aria-labelledby="pf-help">
                <h2 id="pf-help" className={ui.label}>Help with the words</h2>
                <ProductAi
                  credits={aiCredits}
                  input={{ name, course, material, short, story }}
                  onWrite={(t) => {
                    setShort(t.short);
                    setStory(t.story);
                  }}
                />
                <GrammarButton field="product" value={story} available onChange={setStory} />
              </section>}
              {!editing && <SaveAccountCopy />}
            </div>
          </details>

          {editing && (
            <details className={ui.disclosure}>
              <summary>{shown ? 'Hide or delete this product' : 'Delete this product'}</summary>
              <div>
                {shown && <>
                  <p className={ui.help}>Hidden products stay here, and you can put them back any time.</p>
                  <button type="button" className={ui.secondary} onClick={() => void save(false)} disabled={saving}>Hide it from customers</button>
                </>}
                <p className={ui.help}>Deleting is for good. Past orders keep their record of this product.</p>
                <button type="button" className={ui.danger} onClick={remove} disabled={saving}>
                  Delete it
                </button>
              </div>
            </details>
          )}
        </>}
      </div>

      <div className={styles.bar}>
        <div className={styles.barNote}>
          <span role={status?.tone === 'error' ? 'alert' : 'status'} data-tone={status?.tone}>{status?.text ?? (quickUnchanged ? 'No changes yet' : keeping)}</span>
          {editing && dirty && <span className={styles.unsaved}>Unsaved changes</span>}
        </div>
        {!quick && !shown && <button type="button" className={ui.secondary} disabled={saving} onClick={() => void save(false)}>Save for later</button>}
        {quick && <button type="button" className={ui.secondary} disabled={saving} onClick={() => {
          setQuick(false);
          goTo(BOXES.price);
        }}>Change something else</button>}
        {/* Last, so the filled button is in the same place on every form. */}
        <button type="submit" className={ui.primary} disabled={saving || quickUnchanged} data-working={saving || undefined}>
          {saving ? 'Saving…' : quick ? 'Save' : shown ? 'Save changes' : 'Put it in my shop'}
        </button>
      </div>
    </form>
    {!quick && children}
    </>
  );
}
