'use client';
import Choices from '@/components/admin-ui/Choices';


import { useState } from 'react';
import { Plus, X } from '@phosphor-icons/react';
import { FACT_NAME_MAX, FACT_VALUE_MAX, OWN_FACTS_MAX, factKey, hoursLines, type OwnFact } from '@/lib/builder/facts';
import { LIST_MAX, TEXT_MAX, type ProfileHours } from '@/lib/site-profile';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './SiteFactsCard.module.css';

export interface SiteFactsInitial {
  phone: string;
  email: string;
  address: string;
  hours: ProfileHours[];
  facts: OwnFact[];
}

/**
 * Admin → Pages: the site facts page words can hold ({phone}, {lesson price}; lib/builder/facts.ts).
 * Saving changes every page at once, with no Publish. Before a fact a page uses is removed or emptied,
 * it says where and asks. `usedIn`: page names by fact key (lib/site-facts.ts factUsage).
 */
export default function SiteFactsCard({ name, initial, usedIn }: { name: string; initial: SiteFactsInitial; usedIn: Record<string, string[]> }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);
  /** Facts a page uses that this save would remove or empty, waiting for "Save anyway". */
  const [lost, setLost] = useState<{ key: string; gone: boolean; pages: string[] }[] | null>(null);

  const set = <K extends keyof SiteFactsInitial>(k: K, val: SiteFactsInitial[K]) => {
    setV((x) => ({ ...x, [k]: val }));
    setLost(null);
  };

  /** Used facts that would no longer show anything after this save. */
  function wouldLose(): { key: string; gone: boolean; pages: string[] }[] {
    const now = new Map<string, string>([
      ['phone', v.phone],
      ['email', v.email],
      ['address', v.address],
      ['hours', hoursLines(v.hours)],
      ...v.facts.filter((f) => f.name.trim()).map((f) => [factKey(f.name), f.value] as [string, string]),
    ]);
    const before = new Map<string, string>([
      ['phone', saved.phone],
      ['email', saved.email],
      ['address', saved.address],
      ['hours', hoursLines(saved.hours)],
      ...saved.facts.map((f) => [factKey(f.name), f.value] as [string, string]),
    ]);
    const out: { key: string; gone: boolean; pages: string[] }[] = [];
    for (const [key, was] of before) {
      const pages = usedIn[key];
      if (!pages?.length || !was.trim()) continue;
      const next = now.get(key);
      if (next === undefined || !next.trim()) out.push({ key, gone: next === undefined, pages });
    }
    return out;
  }

  async function save(force = false) {
    if (!force) {
      const l = wouldLose();
      if (l.length) {
        setLost(l);
        setMsg(null);
        return;
      }
    }
    setLost(null);
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/site-facts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: SiteFactsInitial };
    setBusy(false);
    if (res.ok && json.success && json.data) {
      setV(json.data);
      setSaved(json.data);
      setMsg({ tone: 'ok', text: 'Saved. Your home page may take a minute to update.' });
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  const hours = v.hours;
  const setHour = (i: number, k: keyof ProfileHours, val: string) => set('hours', hours.map((h, j) => (j === i ? { ...h, [k]: val } : h)));
  const setFact = (i: number, k: keyof OwnFact, val: string) => set('facts', v.facts.map((f, j) => (j === i ? { ...f, [k]: val } : f)));
  const used = (key: string) => usedIn[key]?.length ?? 0;
  const usedNote = (key: string) => (used(key) ? ` Used on ${usedIn[key].join(', ')}.` : '');

  return (
    <form
      className={ui.section}
      aria-labelledby="sf-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 id="sf-title" className={ui.sectionTitle}>Contact details</h2>
      <p className={ui.help}>Saving updates every page that uses these details for {name}. You don’t need to publish again.</p>

      <details className={ui.disclosure}>
        <summary>Use business details in page text</summary>
        <div>
          <p className={ui.help}>Use <strong>Insert my business details</strong> beside a text box, or type a field such as <code className={styles.token}>{'{phone}'}</code>.</p>
          <p className={ui.help}>The public business name is {name}. Use <code className={styles.token}>{'{name}'}</code> to insert it.{usedNote('name')}</p>
        </div>
      </details>

      <div className={styles.pair}>
        <div className={ui.field}>
          <label htmlFor="sf-phone" className={ui.label}>Phone</label>
          <input id="sf-phone" className={ui.input} type="tel" autoComplete="off" maxLength={TEXT_MAX.phone} value={v.phone} onChange={(e) => set('phone', e.target.value)} />
          {used('phone') > 0 && <p className={ui.help}>{usedNote('phone').trim()}</p>}
        </div>
        <div className={ui.field}>
          <label htmlFor="sf-email" className={ui.label}>Email</label>
          <input id="sf-email" className={ui.input} type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={TEXT_MAX.email} value={v.email} onChange={(e) => set('email', e.target.value)} />
          {used('email') > 0 && <p className={ui.help}>{usedNote('email').trim()}</p>}
        </div>
      </div>
      <div className={ui.field}>
        <label htmlFor="sf-address" className={ui.label}>Address</label>
        <textarea id="sf-address" className={`${ui.textarea} ${styles.short}`} rows={2} maxLength={TEXT_MAX.address} value={v.address} onChange={(e) => set('address', e.target.value)} />
        {used('address') > 0 && <p className={ui.help}>{usedNote('address').trim()}</p>}
      </div>

      <details className={ui.disclosure} name="contact">
        <summary>Opening hours</summary>
        <div>
          <fieldset className={styles.group}>
            <legend className={ui.label}>Opening hours</legend>
            <p className={ui.help}>One line for each set of days. In a heading or a button they run on one line.{usedNote('hours')}</p>
            <Choices noun="hours" followAdds>
            {hours.map((h, i) => (
              <div key={i} className={styles.row}>
                <div className={ui.field}>
                  <label htmlFor={`sf-days-${i}`} className={styles.small}>Days</label>
                  <input id={`sf-days-${i}`} className={ui.input} maxLength={40} placeholder="Monday – Friday" value={h.days} onChange={(e) => setHour(i, 'days', e.target.value)} />
                </div>
                <div className={ui.field}>
                  <label htmlFor={`sf-time-${i}`} className={styles.small}>Hours</label>
                  <input id={`sf-time-${i}`} className={ui.input} maxLength={60} placeholder="10 AM to 6 PM, or Closed" value={h.time} onChange={(e) => setHour(i, 'time', e.target.value)} />
                </div>
                <button type="button" className={`${ui.iconBtn} ${styles.remove}`} onClick={() => set('hours', hours.filter((_, j) => j !== i))} aria-label={`Remove opening hours line ${i + 1}`}>
                  <X size={14} />
                </button>
              </div>
            ))}
            </Choices>
            {hours.length < LIST_MAX.hours && (
              <button type="button" className={`${ui.secondary} ${styles.add}`} onClick={() => set('hours', [...hours, { days: '', time: '' }])}>
                <Plus size={14} aria-hidden="true" /> Add a line
              </button>
            )}
          </fieldset>
        </div>
      </details>

      <details className={ui.disclosure} name="contact">
        <summary>Advanced · shared words</summary>
        <div>
          <fieldset className={styles.group}>
            <legend className={ui.label}>Your own facts</legend>
            <p className={ui.help}>
              Anything you write on more than one page and may change, like a price or a season. The name goes in braces: a fact named “Lesson price” is
              written <code className={styles.token}>{'{lesson price}'}</code>.
            </p>
            <Choices noun="shared words" followAdds>
            {v.facts.map((f, i) => {
              const key = f.name.trim() ? factKey(f.name) : '';
              return (
                <div key={i} className={styles.row}>
                  <div className={ui.field}>
                    <label htmlFor={`sf-name-${i}`} className={styles.small}>Name</label>
                    <input id={`sf-name-${i}`} className={ui.input} maxLength={FACT_NAME_MAX} placeholder="Lesson price" value={f.name} onChange={(e) => setFact(i, 'name', e.target.value)} />
                    {key && <p className={ui.help}>Write <code className={styles.token}>{`{${key}}`}</code>.{usedNote(key)}</p>}
                  </div>
                  <div className={ui.field}>
                    <label htmlFor={`sf-value-${i}`} className={styles.small}>Shows as</label>
                    <input id={`sf-value-${i}`} className={ui.input} maxLength={FACT_VALUE_MAX} placeholder="$40 an hour" value={f.value} onChange={(e) => setFact(i, 'value', e.target.value)} />
                  </div>
                  <button type="button" className={`${ui.iconBtn} ${styles.remove}`} onClick={() => set('facts', v.facts.filter((_, j) => j !== i))} aria-label={`Remove ${f.name.trim() || `fact ${i + 1}`}`}>
                    <X size={14} />
                  </button>
                </div>
              );
            })}
            </Choices>
            {v.facts.length < OWN_FACTS_MAX && (
              <button type="button" className={`${ui.secondary} ${styles.add}`} onClick={() => set('facts', [...v.facts, { name: '', value: '' }])}>
                <Plus size={14} aria-hidden="true" /> Add a fact
              </button>
            )}
          </fieldset>
        </div>
      </details>

      {lost && (
        <div className={styles.confirm} role="alert">
          <p>
            {lost.map((l, i) => (
              <span key={l.key}>
                {i > 0 && ' '}
                <code className={styles.token}>{`{${l.key}}`}</code> is on {l.pages.join(', ')}.{' '}
                {l.gone ? 'Without the fact, visitors see it just as typed.' : 'Left empty, visitors see nothing there.'}
              </span>
            ))}{' '}
            Change those pages too, or save anyway.
          </p>
          <div className={styles.confirmButtons}>
            <button type="button" className={ui.ghost} onClick={() => setLost(null)}>Go back</button>
            <button type="button" className={ui.primary} disabled={busy} onClick={() => void save(true)}>Save anyway</button>
          </div>
        </div>
      )}

      <div className={styles.saveRow}>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
        <button type="submit" className={ui.primary} disabled={busy}>Save details</button>
      </div>
    </form>
  );
}
