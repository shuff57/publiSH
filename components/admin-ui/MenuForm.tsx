'use client';

import { browserDraft } from '@/lib/admin-drafts';
import { productGroup } from '@/lib/shop-words';
import Tasks from './Tasks';
import Choices from './Choices';
import FormScroll from './FormScroll';
import { useEffect, useRef, useState } from 'react';
import { menuCopiesChanged, menuFields, useMenuDraft } from './MenuDraft';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, CaretRight, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from './PhotoPicker';
import { ACCENT_PRESETS, type Menu, type MenuStatus } from '@/lib/catalog-types';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MenuForm.module.css';
import { useSite } from '@/components/SiteProvider';

type Props = {
  pickEnabled?: boolean;
  allowPick?: boolean;
  menu?: Menu;
  currentTitle?: string;
  live: boolean;
  pieceCount?: number;
};

export default function MenuForm(props: Props) {
  const recovery = useMenuDraft(props.menu?.id);
  if (recovery === undefined) return <p role="status">Checking for unfinished work…</p>;
  return <MenuEditor {...props} recovery={recovery} />;
}

function MenuEditor({ menu, live, currentTitle, pieceCount = 0, allowPick, pickEnabled, recovery }: Props & {
  recovery: ReturnType<typeof useMenuDraft>;
}) {
  const brand = useSite();
  const group = productGroup(brand);
  const pastLabel = 'Past ' + group.plural.toLowerCase();
  const STATUS: [MenuStatus, string][] = [
    ['draft', 'Hidden from visitors'],
    ['current', 'Home page'],
    ['past', pastLabel],
  ];
  const router = useRouter();
  const area = useRef<HTMLDivElement>(null);
  const editing = Boolean(menu);
  const original = menuFields(menu);
  const base = JSON.stringify(original);
  const saved = recovery?.copy;
  const resume = saved?.base === base ? saved : null;
  const initial = resume?.fields ?? original;
  const [task, setTask] = useState(resume?.task ?? 0);
  const [title, setTitle] = useState(initial.title);
  const [served, setServed] = useState(initial.served);
  const [note, setNote] = useState(initial.note);
  const [status, setStatus] = useState<MenuStatus>(initial.status);
  const [accent, setAccent] = useState(initial.accent);
  const [cover, setCover] = useState(initial.cover);
  const [courses, setCourses] = useState(initial.courses);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);
  const replacesCurrent = status === 'current' && menu?.status !== 'current' && currentTitle !== undefined;
  const relocation = replacesCurrent ? `“${currentTitle}” will move to ${pastLabel}.` : '';
  const renaming = menu && title.trim() && title.trim() !== menu.title;
  const teamOnly = !live || (status === 'draft' && (!menu || menu.status === 'draft'));
  const saveLabel = !live && status !== 'draft' ? 'Save for launch' :
    teamOnly ? 'Save ' + group.noun + ' for team' : 'Update shop';
  const outcome = !live ? (status === 'draft' ? 'Only your team can see it.' :
    status === 'current' ? 'Home page when you go live.' : pastLabel + ' when you go live.') +
    ' Visitors still see the offline message.' :
    status === 'draft' && menu && menu.status !== 'draft' ? 'Visitors will no longer see this ' + group.noun + '.' :
    status === 'draft' ? 'Only your team can see this draft.' :
      status === 'past' ? 'Visitors can see it in ' + pastLabel + ' right away.' : 'Visitors can see changes on the home page right away.';
  const fields = { title, served, note, status, accent, cover, courses };
  const changed = JSON.stringify(fields) !== base;
  const content = changed ? JSON.stringify({ base, fields, task }) : null;
  const disk = recovery?.disk;
  const [stale, setStale] = useState(Boolean(saved && !resume));
  const [stored, setStored] = useState(resume ? content : null);
  const [failed, setFailed] = useState(false);
  const previous = useRef(stored);

  // Clearing on revert also cancels any slower write still in flight.
  useEffect(() => {
    if (!disk || stale || previous.current === content) return;
    previous.current = content;
    void disk.write(content).then(written => {
      if (written) {
        setStored(content);
        menuCopiesChanged();
      }
    }).catch(() => setFailed(true));
  }, [content, disk, stale]);

  async function clearCopy() {
    if (stale) return;
    try {
      if (await disk?.write(null)) menuCopiesChanged();
    } catch {
      setFailed(true);
    }
  }

  function discard() {
    const draftTitle = (stale ? saved?.fields.title : title)?.trim() || original.title || 'Untitled ' + group.noun;
    if (!window.confirm(`Discard your private edits to “${draftTitle}”? The shop will stay unchanged.`)) return;
    if (stale) {
      void disk?.write(null).then(written => {
        if (!written) return;
        setStale(false);
        menuCopiesChanged();
      }).catch(() => setFailed(true));
      return;
    }
    setTitle(original.title);
    setServed(original.served);
    setNote(original.note);
    setStatus(original.status);
    setAccent(original.accent);
    setCover(original.cover);
    setCourses(original.courses);
    setTask(0);
    setMsg(null);
  }

  function moveCourse(i: number, by: -1 | 1) {
    setCourses((l) => {
      const next = [...l];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (e.currentTarget.querySelector('[data-uploading]')) {
      setMsg({ tone: 'error', text: 'Your photo is uploading. Wait for it to finish, then save again.' });
      return;
    }
    if (!title.trim()) {
      setTask(0);
      setMsg({ tone: 'error', text: `Give your ${group.noun} a title.` });
      requestAnimationFrame(() => document.getElementById('mf-title')?.focus());
      return;
    }
    if (replacesCurrent || (!teamOnly && changed)) {
      if (!window.confirm(`Save “${title.trim()}”? ${outcome} ${relocation}`.trim())) return;
    }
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
      await clearCopy();
      router.push('/admin/menus');
      router.refresh();
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Could not save';
      if (/course/i.test(error)) setTask(1);
      else if (/photo|accent/i.test(error)) setTask(2);
      setMsg({ tone: 'error', text: error.replace(/courses/g, 'groups').replace(/Course/g, 'Group') });
      setSaving(false);
    }
  }

  async function remove() {
    if (!menu || !window.confirm(`Delete "${menu.title}"? Its products are kept under "No ${group.noun}".`)) return;
    setSaving(true);
    const res = await fetch(`/api/admin/menus/${menu.id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) {
      await disk?.write(null).catch(() => setFailed(true));
      router.push('/admin/menus');
      router.refresh();
    } else {
      setSaving(false);
      const result = await res?.json().catch(() => null) as { error?: string } | null | undefined;
      setMsg({ tone: 'error', text: result?.error || `Could not delete the ${group.noun}.` });
    }
  }

  // The short Details form has room for the action beside the edits. Keep it
  // outside the scrolling fields when more controls or a warning are open.
  const [room, setRoom] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const screen = window.matchMedia('(min-width: 375px) and (min-height: 740px)');
    const fields = area.current!;
    const update = () => setRoom(screen.matches);
    const checkPanels = () => setExpanded(!!fields.querySelector('details[open]'));
    update();
    checkPanels();
    screen.addEventListener('change', update);
    fields.addEventListener('toggle', checkPanels, true);
    return () => {
      screen.removeEventListener('change', update);
      fields.removeEventListener('toggle', checkPanels, true);
    };
  }, []);
  const inlineSave = room && task === 0 && !stale && !expanded && !replacesCurrent &&
    !(status === 'current' && pieceCount === 0) && title.length <= 45 && original.title.length <= 45;
  const saveBar = (
    <div className={ui.saveBar}>
      <div className={ui.saveMessage}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">
          {msg?.text ?? (failed ? 'Browser copy unavailable. Save before leaving.' :
            changed ? (stale || !disk ? 'Unsaved changes · Save before leaving' :
              stored === content ? browserDraft : 'Saving private draft…') : '')}
        </span>
      </div>
      {changed && !msg && <span className={styles.outcome} id="menu-outcome">
        {renaming ? <strong>“{menu.title}” → “{title.trim()}”</strong> : title.trim() && <strong>“{title.trim()}”</strong>}
        {outcome} {relocation}
      </span>}
      <button type="submit" className={ui.primary} disabled={saving} aria-describedby={changed && !msg ? 'menu-outcome' : undefined}>
        {editing ? saveLabel : 'Create ' + group.noun}
      </button>
      {!inlineSave && <FormScroll area={area} />}
    </div>
  );
  return (
    <form className={ui.form} data-menu-form data-inline-save={inlineSave || undefined} onSubmit={save} onChange={() => setMsg(null)} noValidate>
      <div ref={area} className={ui.formBody} inert={saving}>
        <div className={styles.menuHeading}>
          <Link href="/admin/menus" className={ui.back}>
            <ArrowLeft size={14} aria-hidden="true" /> {group.plural}
          </Link>
          <h1 className={ui.title}>{renaming && <small className={ui.shopTitle}>Saved {group.noun} title </small>}{editing ? menu!.title : 'New ' + group.noun}</h1>
        </div>

        {stale && <div className={ui.section} role="alert">
          <p>This {group.noun} changed since your private edits. You’re seeing the latest saved version.</p>
          <details className={ui.disclosure}>
            <summary>Review my earlier edits</summary>
            <p>{saved?.fields.title} · {saved?.fields.served}</p>
            <p>{saved?.fields.note}</p>
            <p>{saved?.fields.courses.join(' · ')}</p>
            <p>{saved?.fields.status} · {saved?.fields.accent}</p>
            {saved?.fields.cover[0] && <p>Cover photo · {saved.fields.cover[0]}</p>}
            <button type="button" className={ui.secondary} onClick={discard}>Discard earlier edits</button>
          </details>
        </div>}
        <Tasks label={'Edit ' + group.noun} names={['Details', 'Categories', 'Design']} active={task} onChange={setTask}>
          <section className={ui.section} aria-label={group.name + ' details'}>
            <div className={ui.field}>
              <label htmlFor="mf-title" className={ui.label}>
                {group.name} title{editing && title !== menu!.title && ' · Private draft'}
              </label>
              <input
                id="mf-title"
                className={ui.input}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={80}
                placeholder={'The Winter ' + group.name}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="mf-served" className={ui.label}>
                Subtitle <span className={ui.optional}>shown under the title</span>
              </label>
              <input
                id="mf-served"
                className={ui.input}
                value={served}
                onChange={(e) => setServed(e.target.value)}
                maxLength={80}
                placeholder="February 2027"
              />
            </div>
            <details className={ui.disclosure}>
              <summary>{note.trim() ? 'Edit maker note' : 'Add a maker note'}</summary>
              <div className={ui.field}>
                <label htmlFor="mf-note" className={ui.label}>A note from the maker (optional)</label>
                <textarea id="mf-note" className={ui.textarea} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} />
              </div>
            </details>
          </section>
          <section className={ui.section} aria-labelledby="mf-courses">
            <h2 id="mf-courses" className={ui.sectionTitle}>
              {group.name} groups
            </h2>
            <p className={ui.sectionHelp}>Group products together, like “Gifts” or “For the home”. Use the arrows to move a group.</p>
            {courses.length > 0 && (
              <Choices className={ui.optionRows} noun="groups" followAdds>
                {courses.map((c, i) => (
                  <div key={i} className={`${ui.optionRow} ${ui.optionRowCourse}`}>
                    <input
                      className={ui.input}
                      value={c}
                      maxLength={40}
                      aria-label={`Course ${i + 1}`}
                      onChange={(e) => setCourses((l) => l.map((x, j) => (j === i ? e.target.value : x)))}
                    />
                    <button
                      type="button"
                      className={ui.iconBtn}
                      onClick={() => moveCourse(i, -1)}
                      disabled={i === 0}
                      aria-label={`Move ${c || 'course'} up`}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      type="button"
                      className={ui.iconBtn}
                      onClick={() => moveCourse(i, 1)}
                      disabled={i === courses.length - 1}
                      aria-label={`Move ${c || 'course'} down`}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      type="button"
                      className={ui.iconBtn}
                      onClick={() => setCourses((l) => l.filter((_, j) => j !== i))}
                      aria-label={`Remove ${c || 'course'}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </Choices>
            )}
            <div>
              <button type="button" className={ui.secondary} onClick={() => setCourses((l) => [...l, ''])}>
                <Plus size={14} aria-hidden="true" /> Add a group
              </button>
            </div>
          </section>
          <>
            {/* Live preview of the top of the menu card, so the accent can be judged in place. */}
            <div className={styles.preview} style={{ ['--season' as string]: accent }} aria-hidden="true">
              <p className={styles.brand}>{brand.name}</p>
              <p className={styles.pTitle}>{title || 'The Winter ' + group.name}</p>
              <p className={styles.pServed}>{served || 'December 2026 to February 2027'}</p>
              <div className={styles.rule}>
                <i />
              </div>
              <p className={styles.pCourse}>{courses[0] || 'Ornaments'}</p>
            </div>
            <section className={ui.section} aria-labelledby="mf-accent">
              <h2 id="mf-accent" className={ui.sectionTitle}>
                {group.name} color
              </h2>
              <p className={ui.sectionHelp}>Used for dates, stock notes and the diamond on the {group.noun}.</p>
              <Choices className={ui.presets} noun="colors">
                {ACCENT_PRESETS.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    className={ui.preset}
                    aria-pressed={accent.toLowerCase() === p.hex.toLowerCase()}
                    onClick={() => setAccent(p.hex)}
                  >
                    <i style={{ background: p.hex }} /> {p.name}
                  </button>
                ))}
                <label className={ui.preset}>
                  <input
                    type="color"
                    value={accent}
                    onChange={(e) => setAccent(e.target.value)}
                    className={styles.colorRaw}
                    aria-label="Pick any color"
                  />
                  Any color
                </label>
              </Choices>
            </section>
            <section className={ui.section} aria-labelledby="mf-cover">
              <h2 id="mf-cover" className={ui.sectionTitle}>
                Cover photo <span className={ui.optional}>optional</span>
              </h2>
              <p className={ui.sectionHelp}>Shown in past {group.noun}s. The home page uses the signature piece instead.</p>
              <PhotoPicker value={cover} onChange={setCover} folder={`menu-${title || 'cover'}`} single />
            </section>
          </>
        </Tasks>
        {inlineSave && saveBar}
        <details className={ui.disclosure} open={replacesCurrent || (status === 'current' && pieceCount === 0)}>
          <summary><span>{group.name} settings<span className={ui.closedSummary}> · {STATUS.find(([value]) => value === status)?.[1]}{allowPick && menu && (' · Artist’s Pick ' + (pickEnabled ? 'on' : 'off'))}</span></span></summary>
          <strong id="menu-placement">Where visitors find this {group.noun}</strong>
          {menu && <p className={ui.help}>Saved placement for “{menu.title}” · {STATUS.find(([value]) => value === menu.status)?.[1]}</p>}
          {status !== original.status && <p className={ui.help}>New placement · Private until you save</p>}
          <p className={ui.help}>Only one {group.noun} can be on the home page. {relocation}</p>
          <div className={ui.segmented + ' ' + styles.placement} role="radiogroup" aria-labelledby="menu-placement">
            {STATUS.map(([value, label]) => (
              <label key={value} className={ui.segment}>
                <input type="radio" name="status" value={value} checked={status === value} onChange={() => setStatus(value)} />
                <span>{label}<small>{value === 'draft' ? 'Your team only' :
                  value === 'current' ? (live ? 'Visitors see it now' : 'When you go live') :
                    (live ? 'Visitors can browse it now' : 'When you go live')}</small></span>
              </label>
            ))}
          </div>
          {status === 'current' && pieceCount === 0 && (
            <p className={ui.help} style={{ color: 'var(--warn-text)' }}>
              This {group.noun} has no products yet. Add products to show them on your home page.
            </p>
          )}
          {allowPick && menu && (
            <Link className={`${ui.secondary} ${styles.pickLink}`} href={`/admin/menus/${menu.id}/artist-pick`}>
              <span>Configure Artist’s Pick<small>{pickEnabled ? 'On' : 'Off'} · Offer a surprise piece</small></span>
              <CaretRight size={20} weight="bold" aria-hidden />
            </Link>
          )}
        </details>
        {(editing || (changed && !stale)) && (
          <details className={ui.disclosure}>
            <summary>{changed && !stale ? 'Draft options' : 'Manage ' + group.noun}</summary>
            {changed && !stale && (
              <button type="button" className={styles.discard} disabled={saving} onClick={discard}>Discard private edits</button>
            )}
            {editing && (
              <details className={ui.disclosure}>
                <summary>Delete this {group.noun}</summary>
                <div>
                  <button type="button" className={ui.danger} onClick={remove} disabled={saving}>
                    Delete {group.noun}
                  </button>
                </div>
              </details>
            )}
          </details>
        )}
      </div>
      {inlineSave ? <FormScroll area={area} /> : saveBar}
    </form>
  );
}
