'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ProductAi from './ProductAi';
import { ArrowLeft, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from './PhotoPicker';
import { optionName, type Menu, type Piece, type StockKind } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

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
  /** Menu to preselect for a new piece (from ?menu= on the list page). */
  defaultMenuId?: number | null;
  /** Ask AI credits this month, when the site's plan includes Ask AI. */
  aiCredits?: { left: number; limit: number } | null;
}

type SizeRow = { label: string; note: string; priceDelta: string };

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

export default function PieceForm({ menus, piece, defaultMenuId, aiCredits }: Props) {
  const router = useRouter();
  const editing = Boolean(piece);
  const initialMenu = piece?.menuId ?? defaultMenuId ?? menus.find((m) => m.status === 'current')?.id ?? null;

  const [images, setImages] = useState<string[]>(piece?.images ?? []);
  const [name, setName] = useState(piece?.name ?? '');
  const [price, setPrice] = useState(piece ? String(piece.price) : '');
  const [short, setShort] = useState(piece?.short ?? '');
  const [story, setStory] = useState(piece?.story ?? '');
  const [menuId, setMenuId] = useState<string>(initialMenu ? String(initialMenu) : '');
  const [course, setCourse] = useState(piece?.course ?? '');
  const [newCourse, setNewCourse] = useState(false);

  const s = piece?.stock;
  const [stockKind, setStockKind] = useState<StockKind>(s?.kind ?? 'made-to-order');
  const [total, setTotal] = useState(s?.kind === 'limited' ? String(s.total) : '12');
  const [remaining, setRemaining] = useState(s?.kind === 'limited' ? String(s.remaining) : '');
  const [qty, setQty] = useState(s?.kind === 'in-stock' ? String(s.qty) : '');
  const [leadDays, setLeadDays] = useState(s?.kind === 'made-to-order' ? String(s.leadDays) : '7');

  // The first choice: its name (Finish, Scent...), shown as colour swatches or as named buttons, and
  // what each choice adds to the price.
  const [name1, setName1] = useState(piece?.optionNames.first ?? '');
  const [name2, setName2] = useState(piece?.optionNames.second ?? '');
  const [finishes, setFinishes] = useState<{ name: string; hex: string; priceDelta: string }[]>(
    (piece?.finishes ?? []).map((f) => ({ name: f.name, hex: f.hex, priceDelta: f.priceDelta ? String(f.priceDelta) : '' }))
  );
  const [swatches, setSwatches] = useState(() => (piece?.finishes.length ? piece.finishes.every((f) => f.hex) : true));
  const first = optionName({ first: name1, second: name2 }, 1);
  const second = optionName({ first: name1, second: name2 }, 2);
  const [sizes, setSizes] = useState<SizeRow[]>(
    (piece?.sizes ?? []).map((x) => ({ label: x.label, note: x.note ?? '', priceDelta: x.priceDelta ? String(x.priceDelta) : '' }))
  );
  const p = piece?.personalization;
  const [persoOn, setPersoOn] = useState(Boolean(p));
  const [persoLabel, setPersoLabel] = useState(p?.label ?? 'Name');
  const [persoMax, setPersoMax] = useState(String(p?.maxLength ?? 12));
  const [persoPrice, setPersoPrice] = useState(p?.price ? String(p.price) : '');
  const [persoRequired, setPersoRequired] = useState(p?.required ?? false);

  const [material, setMaterial] = useState(piece?.material ?? '');
  const [care, setCare] = useState(piece?.care ?? '');
  const [visible, setVisible] = useState(piece?.visible ?? true);

  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  const menu = menus.find((m) => String(m.id) === menuId);
  const courseChoices = useMemo(() => {
    const list = [...(menu?.courses ?? [])];
    if (course && !list.includes(course)) list.push(course);
    return list;
  }, [menu, course]);
  const typingCourse = newCourse || courseChoices.length === 0;

  function body() {
    const stock =
      stockKind === 'limited'
        ? { kind: 'limited', total: num(total), remaining: remaining.trim() === '' ? num(total) : num(remaining) }
        : stockKind === 'in-stock'
          ? { kind: 'in-stock', qty: num(qty) }
          : { kind: 'made-to-order', leadDays: num(leadDays) };
    return {
      name,
      price: num(price),
      short,
      story,
      menuId: menuId ? Number(menuId) : null,
      course: course.trim(),
      images,
      stock,
      optionNames: { first: name1.trim(), second: name2.trim() },
      finishes: finishes
        .filter((f) => f.name.trim())
        .map((f) => ({ name: f.name, hex: swatches ? f.hex || '#A9744A' : '', priceDelta: f.priceDelta.trim() ? Number(f.priceDelta) : 0 })),
      sizes: sizes
        .filter((x) => x.label.trim())
        .map((x) => ({ label: x.label, note: x.note, priceDelta: x.priceDelta.trim() ? Number(x.priceDelta) : 0 })),
      personalization: persoOn
        ? { label: persoLabel, maxLength: num(persoMax), price: persoPrice.trim() ? Number(persoPrice) : 0, required: persoRequired }
        : null,
      material,
      care,
      visible,
    };
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (images.length === 0 && visible) {
      setStatus({ tone: 'error', text: 'Add at least one photo, or turn off "Show on the site" to save a draft.' });
      return;
    }
    setSaving(true);
    setStatus({ tone: 'info', text: 'Saving…' });
    try {
      const res = await fetch(editing ? `/api/admin/pieces/${piece!.id}` : '/api/admin/pieces', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body()),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      setStatus({ tone: 'ok', text: 'Saved.' });
      router.push('/admin/pieces');
      router.refresh();
    } catch (err) {
      setStatus({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save' });
      setSaving(false);
    }
  }

  async function remove() {
    if (!piece || !window.confirm(`Take "${piece.name}" off the shop? Past orders keep their record of it.`)) return;
    setSaving(true);
    const res = await fetch(`/api/admin/pieces/${piece.id}`, { method: 'DELETE' });
    if (res.ok) {
      router.push('/admin/pieces');
      router.refresh();
    } else {
      setSaving(false);
      setStatus({ tone: 'error', text: 'Could not remove the piece.' });
    }
  }

  const addFinish = (f: { name: string; hex: string } = { name: '', hex: '#A9744A' }) =>
    setFinishes((list) => (f.name && list.some((x) => x.name === f.name) ? list : [...list, { ...f, priceDelta: '' }]));

  return (
    <form className={ui.form} onSubmit={save} noValidate>
      <div>
        <Link href="/admin/pieces" className={ui.back}>
          <ArrowLeft size={14} aria-hidden="true" /> Pieces
        </Link>
        <h1 className={ui.title}>{editing ? piece!.name : 'New piece'}</h1>
        {editing && piece!.visible && (
          <p className={ui.sub}>
            <Link href={`/piece/${piece!.slug}`} target="_blank" style={{ color: 'var(--accent-hover)' }}>
              View on the site
            </Link>
          </p>
        )}
      </div>

      <section className={ui.section} aria-labelledby="sec-photos">
        <h2 id="sec-photos" className={ui.sectionTitle}>Photos</h2>
        <p className={ui.sectionHelp}>The first photo is the main one on the menu and in the gallery.</p>
        <PhotoPicker value={images} onChange={setImages} folder={name || 'piece'} />
      </section>

      <section className={ui.section} aria-labelledby="sec-basics">
        <h2 id="sec-basics" className={ui.sectionTitle}>The piece</h2>
        <div className={ui.field}>
          <label htmlFor="pf-name" className={ui.label}>Name</label>
          <input id="pf-name" className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        </div>
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor="pf-price" className={ui.label}>Price</label>
            <div className={ui.money}>
              <input id="pf-price" className={ui.input} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required />
            </div>
          </div>
        </div>
        <div className={ui.field}>
          <label htmlFor="pf-short" className={ui.label}>One line for the menu</label>
          <input id="pf-short" className={ui.input} value={short} onChange={(e) => setShort(e.target.value)} maxLength={120} placeholder="An open lattice that throws a snowflake shadow" />
        </div>
        <div className={ui.field}>
          <label htmlFor="pf-story" className={ui.label}>About this piece</label>
          <textarea id="pf-story" className={ui.textarea} value={story} onChange={(e) => setStory(e.target.value)} maxLength={2000} />
          <p className={ui.help}>A few sentences: how it is made, what makes it special, how to use it.</p>
        </div>
        {aiCredits && (
          <ProductAi
            credits={aiCredits}
            input={{ name, course, material, short, story }}
            onWrite={(t) => {
              setShort(t.short);
              setStory(t.story);
            }}
          />
        )}
      </section>

      <section className={ui.section} aria-labelledby="sec-menu">
        <h2 id="sec-menu" className={ui.sectionTitle}>Menu</h2>
        <div className={`${ui.two} ${ui.stackPhone}`}>
          <div className={ui.field}>
            <label htmlFor="pf-menu" className={ui.label}>Menu</label>
            <select id="pf-menu" className={ui.select} value={menuId} onChange={(e) => { setMenuId(e.target.value); setNewCourse(false); }}>
              <option value="">Not on a menu yet</option>
              {menus.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}{m.status === 'current' ? ' (current)' : m.status === 'draft' ? ' (draft)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className={ui.field}>
            <label htmlFor="pf-course" className={ui.label}>Course</label>
            {typingCourse ? (
              <input id="pf-course" className={ui.input} value={course} onChange={(e) => setCourse(e.target.value)} maxLength={40} placeholder="e.g. Ornaments" />
            ) : (
              <select
                id="pf-course"
                className={ui.select}
                value={course}
                onChange={(e) => {
                  if (e.target.value === NEW_COURSE) { setNewCourse(true); setCourse(''); } else setCourse(e.target.value);
                }}
              >
                <option value="">Choose a course</option>
                {courseChoices.map((c) => <option key={c} value={c}>{c}</option>)}
                <option value={NEW_COURSE}>New course…</option>
              </select>
            )}
          </div>
        </div>
        <p className={ui.help}>Courses group pieces on the menu card, like &ldquo;Ornaments&rdquo; or &ldquo;For the table&rdquo;. A new course is added to the menu.</p>
      </section>

      <section className={ui.section} aria-labelledby="sec-stock">
        <h2 id="sec-stock" className={ui.sectionTitle}>Stock</h2>
        <div className={ui.segmented} role="radiogroup" aria-labelledby="sec-stock">
          {([
            ['made-to-order', 'Made to order', 'Printed after it sells'],
            ['limited', 'Limited run', 'A set number'],
            ['in-stock', 'In stock', 'Already printed'],
          ] as const).map(([kind, label, sub]) => (
            <label key={kind} className={ui.segment}>
              <input type="radio" name="stock" value={kind} checked={stockKind === kind} onChange={() => setStockKind(kind)} />
              <span>{label}<small>{sub}</small></span>
            </label>
          ))}
        </div>
        {stockKind === 'made-to-order' && (
          <div className={ui.field}>
            <label htmlFor="pf-lead" className={ui.label}>Ships in about (days)</label>
            <input id="pf-lead" className={ui.input} inputMode="numeric" value={leadDays} onChange={(e) => setLeadDays(e.target.value)} />
            <p className={ui.help}>Shown as &ldquo;Printed when you order. Ships in about {leadDays || 'N'} days.&rdquo;</p>
          </div>
        )}
        {stockKind === 'limited' && (
          <div className={ui.two}>
            <div className={ui.field}>
              <label htmlFor="pf-total" className={ui.label}>Number made</label>
              <input id="pf-total" className={ui.input} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} />
            </div>
            <div className={ui.field}>
              <label htmlFor="pf-remaining" className={ui.label}>Still available</label>
              <input id="pf-remaining" className={ui.input} inputMode="numeric" value={remaining} placeholder={total} onChange={(e) => setRemaining(e.target.value)} />
            </div>
          </div>
        )}
        {stockKind === 'in-stock' && (
          <div className={ui.field}>
            <label htmlFor="pf-qty" className={ui.label}>Number on hand</label>
            <input id="pf-qty" className={ui.input} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
        )}
      </section>

      <section className={ui.section} aria-labelledby="sec-finishes">
        <h2 id="sec-finishes" className={ui.sectionTitle}>First choice: {first} <span className={ui.optional}>optional</span></h2>
        <p className={ui.sectionHelp}>What the buyer picks first: colours, scents, flavours. Leave empty when there is nothing to pick.</p>
        <div className={ui.two}>
          <div className={ui.field}>
            <label htmlFor="pf-name1" className={ui.label}>Called</label>
            <input id="pf-name1" className={ui.input} value={name1} maxLength={30} placeholder="Finish" autoComplete="off" onChange={(e) => setName1(e.target.value)} />
          </div>
          <div className={ui.field}>
            <span className={ui.label} id="pf-show">Shown as</span>
            <div className={ui.segmented} role="radiogroup" aria-labelledby="pf-show">
              <label className={ui.segment}>
                <input type="radio" name="pf-show" checked={swatches} onChange={() => setSwatches(true)} />
                <span>Colour dots</span>
              </label>
              <label className={ui.segment}>
                <input type="radio" name="pf-show" checked={!swatches} onChange={() => setSwatches(false)} />
                <span>Names</span>
              </label>
            </div>
          </div>
        </div>
        {finishes.length > 0 && (
          <div className={ui.optionRows}>
            {finishes.map((f, i) => (
              <div key={i} className={`${ui.optionRow} ${ui.optionRowChoice}`} data-swatch={swatches || undefined}>
                {swatches && (
                  <input type="color" className={ui.colorInput} value={f.hex || '#A9744A'} aria-label={`${first} ${i + 1} color`}
                    onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} />
                )}
                <input className={ui.input} value={f.name} placeholder={`${first} name`} aria-label={`${first} ${i + 1} name`} maxLength={40}
                  onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <div className={ui.money}>
                  <input className={ui.input} value={f.priceDelta} placeholder="+0" inputMode="decimal" aria-label={`${first} ${i + 1} extra price`}
                    onChange={(e) => setFinishes((l) => l.map((x, j) => (j === i ? { ...x, priceDelta: e.target.value } : x)))} />
                </div>
                <button type="button" className={ui.iconBtn} aria-label={`Remove ${first.toLowerCase()} ${i + 1}`} onClick={() => setFinishes((l) => l.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className={ui.presets}>
          {swatches && FINISH_PRESETS.map((f) => (
            <button key={f.name} type="button" className={ui.preset} aria-pressed={finishes.some((x) => x.name === f.name)} onClick={() => addFinish(f)}>
              <i style={{ background: f.hex }} /> {f.name}
            </button>
          ))}
          <button type="button" className={ui.preset} onClick={() => addFinish(swatches ? undefined : { name: '', hex: '' })}>
            <Plus size={14} /> {swatches ? 'Other' : `Add a ${first.toLowerCase()}`}
          </button>
        </div>
        <p className={ui.help}>The extra price is added to the piece&rsquo;s price when that one is picked. Leave it empty for none.</p>
      </section>

      <section className={ui.section} aria-labelledby="sec-sizes">
        <h2 id="sec-sizes" className={ui.sectionTitle}>Second choice: {second} <span className={ui.optional}>optional</span></h2>
        <p className={ui.sectionHelp}>Leave empty when there is only one. The first one is selected by default.</p>
        <div className={ui.field}>
          <label htmlFor="pf-name2" className={ui.label}>Called</label>
          <input id="pf-name2" className={ui.input} value={name2} maxLength={30} placeholder="Size" autoComplete="off" onChange={(e) => setName2(e.target.value)} />
        </div>
        {sizes.length > 0 && (
          <div className={ui.optionRows}>
            {sizes.map((x, i) => (
              <div key={i} className={`${ui.optionRow} ${ui.optionRowSize}`}>
                <input className={ui.input} value={x.label} placeholder="Name, e.g. Large" aria-label={`${second} ${i + 1} name`} maxLength={30}
                  onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
                <input className={ui.input} value={x.note} placeholder="e.g. 11 cm" aria-label={`${second} ${i + 1} note`} maxLength={30}
                  onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
                <div className={ui.money}>
                  <input className={ui.input} value={x.priceDelta} placeholder="+0" inputMode="decimal" aria-label={`${second} ${i + 1} extra price`}
                    onChange={(e) => setSizes((l) => l.map((y, j) => (j === i ? { ...y, priceDelta: e.target.value } : y)))} />
                </div>
                <button type="button" className={ui.iconBtn} aria-label={`Remove ${second.toLowerCase()} ${i + 1}`} onClick={() => setSizes((l) => l.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div>
          <button type="button" className={ui.secondary} onClick={() => setSizes((l) => [...l, { label: '', note: '', priceDelta: '' }])}>
            <Plus size={14} aria-hidden="true" /> Add a {second.toLowerCase()}
          </button>
        </div>
      </section>

      <section className={ui.section} aria-labelledby="sec-perso">
        <label className={ui.toggle}>
          <span className={ui.toggleText}>
            <span id="sec-perso" className={ui.sectionTitle}>Personalization</span>
            <small>Let the buyer add a name or short text.</small>
          </span>
          <span className={ui.switch}>
            <input type="checkbox" checked={persoOn} onChange={(e) => setPersoOn(e.target.checked)} />
            <span />
          </span>
        </label>
        {persoOn && (
          <>
            <div className={ui.field}>
              <label htmlFor="pf-plabel" className={ui.label}>What the buyer types</label>
              <input id="pf-plabel" className={ui.input} value={persoLabel} onChange={(e) => setPersoLabel(e.target.value)} maxLength={60} placeholder="Name on the band" />
            </div>
            <div className={ui.two}>
              <div className={ui.field}>
                <label htmlFor="pf-pmax" className={ui.label}>Most characters</label>
                <input id="pf-pmax" className={ui.input} inputMode="numeric" value={persoMax} onChange={(e) => setPersoMax(e.target.value)} />
              </div>
              <div className={ui.field}>
                <label htmlFor="pf-pprice" className={ui.label}>Extra charge</label>
                <div className={ui.money}>
                  <input id="pf-pprice" className={ui.input} inputMode="decimal" value={persoPrice} placeholder="0" onChange={(e) => setPersoPrice(e.target.value)} />
                </div>
              </div>
            </div>
            <label className={ui.toggle}>
              <span className={ui.toggleText}>Required<small>The buyer cannot add the piece to the cart without it.</small></span>
              <span className={ui.switch}>
                <input type="checkbox" checked={persoRequired} onChange={(e) => setPersoRequired(e.target.checked)} />
                <span />
              </span>
            </label>
          </>
        )}
      </section>

      <section className={ui.section} aria-labelledby="sec-details">
        <h2 id="sec-details" className={ui.sectionTitle}>Material and care <span className={ui.optional}>optional</span></h2>
        <div className={ui.field}>
          <label htmlFor="pf-material" className={ui.label}>Material</label>
          <input id="pf-material" className={ui.input} value={material} onChange={(e) => setMaterial(e.target.value)} maxLength={120} placeholder="Matte PLA, hand-sanded and sealed" />
        </div>
        <div className={ui.field}>
          <label htmlFor="pf-care" className={ui.label}>Care</label>
          <input id="pf-care" className={ui.input} value={care} onChange={(e) => setCare(e.target.value)} maxLength={300} placeholder="Dust with a soft brush. Keep out of hot cars." />
        </div>
      </section>

      <section className={ui.section}>
        <label className={ui.toggle}>
          <span className={ui.toggleText}>
            Show on the site
            <small>{visible ? 'Buyers can see this piece on its menu.' : 'Saved as a draft. Only you can see it.'}</small>
          </span>
          <span className={ui.switch}>
            <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
            <span />
          </span>
        </label>
      </section>

      <div className={ui.saveBar}>
        <span className={ui.saveStatus} data-tone={status?.tone} role="status" aria-live="polite">{status?.text}</span>
        {editing && (
          <button type="button" className={ui.danger} onClick={remove} disabled={saving}>Remove</button>
        )}
        <button type="submit" className={ui.primary} disabled={saving}>{editing ? 'Save changes' : 'Add piece'}</button>
      </div>
    </form>
  );
}
