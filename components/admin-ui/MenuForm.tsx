'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from './PhotoPicker';
import { ACCENT_PRESETS, type Menu, type MenuStatus } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MenuForm.module.css';
import { useSite } from '@/components/SiteProvider';

const STATUS: [MenuStatus, string, string][] = [
  ['draft', 'Draft', 'Only you see it'],
  ['current', 'Current', 'On the home page'],
  ['past', 'Past', 'In Past menus'],
];

export default function MenuForm({ menu, hasCurrent, pieceCount = 0 }: { menu?: Menu; hasCurrent: boolean; pieceCount?: number }) {
  const brand = useSite();
  const router = useRouter();
  const editing = Boolean(menu);
  const [title, setTitle] = useState(menu?.title ?? '');
  const [served, setServed] = useState(menu?.served ?? '');
  const [note, setNote] = useState(menu?.note ?? '');
  const [status, setStatus] = useState<MenuStatus>(menu?.status ?? 'draft');
  const [accent, setAccent] = useState(menu?.accent ?? ACCENT_PRESETS[0].hex);
  const [cover, setCover] = useState<string[]>(menu?.cover ? [menu.cover] : []);
  const [courses, setCourses] = useState<string[]>(menu?.courses ?? []);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);

  const replacesCurrent = status === 'current' && menu?.status !== 'current' && hasCurrent;

  function moveCourse(i: number, by: -1 | 1) {
    setCourses((l) => {
      const next = [...l];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (replacesCurrent && !window.confirm('Make this the current menu? The menu being served now moves to Past menus.')) return;
    setSaving(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    try {
      const res = await fetch(editing ? `/api/admin/menus/${menu!.id}` : '/api/admin/menus', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          slug: menu?.slug ?? '',
          served,
          note,
          status,
          accent,
          cover: cover[0] ?? null,
          courses: courses.map((c) => c.trim()).filter(Boolean),
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      router.push('/admin/menus');
      router.refresh();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save' });
      setSaving(false);
    }
  }

  async function remove() {
    if (!menu || !window.confirm(`Delete "${menu.title}"? Its pieces are kept under "Not on a menu".`)) return;
    setSaving(true);
    const res = await fetch(`/api/admin/menus/${menu.id}`, { method: 'DELETE' });
    if (res.ok) {
      router.push('/admin/menus');
      router.refresh();
    } else {
      setSaving(false);
      setMsg({ tone: 'error', text: 'Could not delete the menu.' });
    }
  }

  return (
    <form className={ui.form} onSubmit={save} noValidate>
      <div>
        <Link href="/admin/menus" className={ui.back}>
          <ArrowLeft size={14} aria-hidden="true" /> Menus
        </Link>
        <h1 className={ui.title}>{editing ? menu!.title : 'New menu'}</h1>
      </div>

      {/* Live preview of the top of the menu card, so the accent can be judged in place. */}
      <div className={styles.preview} style={{ ['--season' as string]: accent }} aria-hidden="true">
        <p className={styles.brand}>{brand.name}</p>
        <p className={styles.pTitle}>{title || 'The Winter Menu'}</p>
        <p className={styles.pServed}>{served || 'December 2026 to February 2027'}</p>
        <div className={styles.rule}><i /></div>
        <p className={styles.pCourse}>{courses[0] || 'Ornaments'}</p>
      </div>

      <section className={ui.section} aria-labelledby="mf-basics">
        <h2 id="mf-basics" className={ui.sectionTitle}>The menu</h2>
        <div className={ui.field}>
          <label htmlFor="mf-title" className={ui.label}>Title</label>
          <input id="mf-title" className={ui.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="The Valentine's Menu" />
        </div>
        <div className={ui.field}>
          <label htmlFor="mf-served" className={ui.label}>Served <span className={ui.optional}>shown under the title</span></label>
          <input id="mf-served" className={ui.input} value={served} onChange={(e) => setServed(e.target.value)} maxLength={80} placeholder="February 2027" />
        </div>
        <div className={ui.field}>
          <label htmlFor="mf-note" className={ui.label}>A note from the maker <span className={ui.optional}>optional</span></label>
          <textarea id="mf-note" className={ui.textarea} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} />
        </div>
      </section>

      <section className={ui.section} aria-labelledby="mf-status">
        <h2 id="mf-status" className={ui.sectionTitle}>Status</h2>
        <div className={ui.segmented} role="radiogroup" aria-labelledby="mf-status">
          {STATUS.map(([value, label, sub]) => (
            <label key={value} className={ui.segment}>
              <input type="radio" name="status" value={value} checked={status === value} onChange={() => setStatus(value)} />
              <span>{label}<small>{sub}</small></span>
            </label>
          ))}
        </div>
        {replacesCurrent && <p className={ui.help}>Saving makes this the current menu. The menu served now moves to Past menus.</p>}
        {status === 'current' && pieceCount === 0 && (
          <p className={ui.help} style={{ color: 'var(--warn-text)' }}>
            This menu has no pieces yet. Until you add some, the home page says a new menu is on its way.
          </p>
        )}
      </section>

      <section className={ui.section} aria-labelledby="mf-accent">
        <h2 id="mf-accent" className={ui.sectionTitle}>Seasonal accent</h2>
        <p className={ui.sectionHelp}>One small color for this season: the diamond on the menu card, the dates and the stock notes. Everything else stays the same.</p>
        <div className={ui.presets}>
          {ACCENT_PRESETS.map((p) => (
            <button key={p.hex} type="button" className={ui.preset} aria-pressed={accent.toLowerCase() === p.hex.toLowerCase()} onClick={() => setAccent(p.hex)}>
              <i style={{ background: p.hex }} /> {p.name}
            </button>
          ))}
          <label className={ui.preset}>
            <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className={styles.colorRaw} aria-label="Pick any color" />
            Any color
          </label>
        </div>
      </section>

      <section className={ui.section} aria-labelledby="mf-courses">
        <h2 id="mf-courses" className={ui.sectionTitle}>Courses</h2>
        <p className={ui.sectionHelp}>The groups on the menu card, in order. A piece can also add a new course when you save it.</p>
        {courses.length > 0 && (
          <div className={ui.optionRows}>
            {courses.map((c, i) => (
              <div key={i} className={`${ui.optionRow} ${ui.optionRowCourse}`}>
                <input className={ui.input} value={c} maxLength={40} aria-label={`Course ${i + 1}`}
                  onChange={(e) => setCourses((l) => l.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className={ui.iconBtn} onClick={() => moveCourse(i, -1)} disabled={i === 0} aria-label={`Move ${c || 'course'} up`}><ArrowUp size={16} /></button>
                <button type="button" className={ui.iconBtn} onClick={() => moveCourse(i, 1)} disabled={i === courses.length - 1} aria-label={`Move ${c || 'course'} down`}><ArrowDown size={16} /></button>
                <button type="button" className={ui.iconBtn} onClick={() => setCourses((l) => l.filter((_, j) => j !== i))} aria-label={`Remove ${c || 'course'}`}><X size={16} /></button>
              </div>
            ))}
          </div>
        )}
        <div>
          <button type="button" className={ui.secondary} onClick={() => setCourses((l) => [...l, ''])}>
            <Plus size={14} aria-hidden="true" /> Add a course
          </button>
        </div>
      </section>

      <section className={ui.section} aria-labelledby="mf-cover">
        <h2 id="mf-cover" className={ui.sectionTitle}>Cover photo <span className={ui.optional}>optional</span></h2>
        <p className={ui.sectionHelp}>Shown on the Past menus page. The home page uses the signature piece instead.</p>
        <PhotoPicker value={cover} onChange={setCover} folder={`menu-${title || 'cover'}`} single />
      </section>

      <div className={ui.saveBar}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        {editing && <button type="button" className={ui.danger} onClick={remove} disabled={saving}>Delete</button>}
        <button type="submit" className={ui.primary} disabled={saving}>{editing ? 'Save changes' : 'Create menu'}</button>
      </div>
    </form>
  );
}
