'use client';

// Get started (a new site's preview admin): the checklist and the questionnaire about the business
// (lib/site-profile.ts). Answers save as they are typed; "I'm done" tells the platform owner. In the
// page editor, Your answers → Fill this page puts them into a page.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle, Circle, Plus, X } from '@phosphor-icons/react';
import PhotoPicker from '@/components/admin-ui/PhotoPicker';
import { LIST_MAX, TEXT_MAX, profileProgress, type SiteProfile } from '@/lib/site-profile';
import type { ChecklistStep } from '@/lib/site-profile-checklist';
import { normalizeGoogleReview } from '@/lib/review-link-url';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './GetStarted.module.css';

type TextKey = keyof typeof TEXT_MAX & keyof SiteProfile;

interface RowField {
  key: string;
  label: string;
  max: number;
  long?: boolean;
  placeholder?: string;
}

/** A list of small rows (opening hours, services, questions, reviews), each with a remove button. */
function Rows<T extends Record<string, string>>({ items, fields, max, addLabel, blank, onChange, name }: { items: T[]; fields: RowField[]; max: number; addLabel: string; blank: T; onChange: (v: T[]) => void; name: string }) {
  return (
    <div className={styles.rows}>
      {items.map((it, i) => (
        <div key={i} className={styles.row} data-cols={fields.length}>
          {fields.map((f) => {
            const id = `${name}-${i}-${f.key}`;
            const set = (v: string) => onChange(items.map((x, j) => (j === i ? { ...x, [f.key]: v } : x)));
            return (
              <div key={f.key} className={styles.cell} data-long={f.long || undefined}>
                <label htmlFor={id} className={ui.label}>{f.label}</label>
                {f.long ? (
                  <textarea id={id} className={ui.textarea} rows={2} maxLength={f.max} value={it[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
                ) : (
                  <input id={id} className={ui.input} maxLength={f.max} value={it[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
                )}
              </div>
            );
          })}
          <button type="button" className={`${ui.iconBtn} ${styles.remove}`} onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove ${name} ${i + 1}`}>
            <X size={14} />
          </button>
        </div>
      ))}
      {items.length < max && (
        <button type="button" className={ui.secondary} onClick={() => onChange([...items, { ...blank }])}>
          <Plus size={14} aria-hidden="true" /> {addLabel}
        </button>
      )}
    </div>
  );
}

export default function GetStarted({ initial, submittedAt, checklist, siteName }: { initial: SiteProfile; submittedAt: string | null; checklist: ChecklistStep[]; siteName: string }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const first = useRef(true);
  const pending = useRef<Promise<boolean> | null>(null);
  const latest = useRef(p);
  latest.current = p;

  async function save(): Promise<boolean> {
    setStatus({ tone: 'info', text: 'Saving…' });
    try {
      const res = await fetch('/api/admin/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: latest.current }) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
      setStatus({ tone: 'ok', text: 'Saved' });
      router.refresh();
      return true;
    } catch (err) {
      setStatus({ tone: 'error', text: `${(err as Error).message}. Your answers are still here; it tries again when you type.` });
      return false;
    }
  }

  // Save as they type (a short pause after the last change).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      pending.current = save();
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save reads the latest answers through a ref
  }, [p]);

  const set = <K extends keyof SiteProfile>(k: K, v: SiteProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const text = (k: TextKey, label: string, opts: { long?: boolean; help?: string; placeholder?: string; type?: string } = {}) => (
    <div className={ui.field}>
      <label htmlFor={`gs-${k}`} className={ui.label}>{label}</label>
      {opts.long ? (
        <textarea id={`gs-${k}`} className={ui.textarea} rows={4} maxLength={TEXT_MAX[k]} value={p[k] as string} placeholder={opts.placeholder} onChange={(e) => set(k, e.target.value)} />
      ) : (
        <input id={`gs-${k}`} type={opts.type ?? 'text'} className={ui.input} maxLength={TEXT_MAX[k]} value={p[k] as string} placeholder={opts.placeholder} onChange={(e) => set(k, e.target.value)} />
      )}
      {opts.help && <p className={ui.help}>{opts.help}</p>}
    </div>
  );

  async function done() {
    const saved = await save();
    if (!saved) return;
    const res = await fetch('/api/admin/profile/done', { method: 'POST' });
    setStatus(res.ok ? { tone: 'ok', text: 'Thank you! We have been told, and you can still change any answer.' } : { tone: 'error', text: 'Could not send. Please try again.' });
    router.refresh();
  }

  const { answered, total } = profileProgress(p);
  const stepsDone = checklist.filter((s) => s.done).length;

  return (
    <div className={styles.page}>
      <div className={ui.head}>
        <div>
          <h1 className={ui.title}>Get started</h1>
          <p className={ui.sub}>
            {checklist.length} steps to a finished {siteName} site. The last two tick by themselves as we connect things with you. Your answers save as you type, and you can come back any time.
          </p>
        </div>
      </div>

      <section className={styles.checklist} aria-labelledby="gs-steps">
        <h2 id="gs-steps" className={styles.h2}>
          {stepsDone} of {checklist.length} steps done
        </h2>
        <ol className={styles.steps}>
          {checklist.map((st) => (
            <li key={st.id} className={styles.step} data-done={st.done || undefined}>
              <h3 className={styles.stepTitle}>
                {st.done ? <CheckCircle size={20} weight="fill" aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
                {st.title}
                {st.done && <span className="sr-only"> (done)</span>}
              </h3>
              <ul className={styles.items}>
                {st.items.map((it) => {
                  const done = it.tick ? p[it.tick] : it.done;
                  return (
                    <li key={it.label} data-done={done || undefined}>
                      {it.tick ? (
                        <label className={styles.tick}>
                          <input type="checkbox" checked={p[it.tick]} onChange={(e) => set(it.tick!, e.target.checked)} />
                          <span>{it.label}</span>
                          {it.href && (
                            <Link href={it.href} className={styles.itemLink} target={it.href.startsWith('/') && !it.href.startsWith('/admin') ? '_blank' : undefined}>
                              Open
                            </Link>
                          )}
                        </label>
                      ) : it.href ? (
                        <a href={it.href} className={styles.itemLink}>
                          {done ? '✓ ' : ''}
                          {it.label}
                        </a>
                      ) : (
                        <span>{it.label}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      <form className={styles.form} onSubmit={(e) => e.preventDefault()} aria-describedby="gs-status">
        <fieldset id="questions" className={styles.fieldset}>
          <legend className={styles.legend}>1. Your business</legend>
          {text('name', 'Business name')}
          {text('tagline', 'In one line, what you do', { placeholder: 'Soy candles, hand poured in small batches' })}
          {text('about', 'Your story', { long: true, help: 'How you started, what you make or do, and what makes you different. A few short paragraphs is plenty.' })}
          {text('audience', 'Who your customers are', { long: true })}
          {text('area', 'Town or area you serve')}
        </fieldset>

        <fieldset id="look" className={styles.fieldset}>
          <legend className={styles.legend}>2. Photos and look</legend>
          <div className={ui.field}>
            <span className={ui.label}>Your logo</span>
            <PhotoPicker value={p.logo ? [p.logo] : []} onChange={(urls) => set('logo', urls[0] ?? '')} folder="profile-logo" single />
          </div>
          <div className={ui.field}>
            <span className={ui.label}>Photos ({p.photos.length} of {LIST_MAX.photos})</span>
            <PhotoPicker value={p.photos} onChange={(urls) => set('photos', urls)} folder="profile" max={LIST_MAX.photos} />
            <p className={ui.help}>Your products, your space, you at work. Phone photos are fine.</p>
          </div>
          {text('colours', 'Colours you like', { placeholder: 'Warm white, sage green, nothing too bright' })}
          {text('inspiration', 'Websites or pictures you like', { long: true, help: 'Links are welcome. Say what you like about each.' })}
        </fieldset>

        <fieldset id="content" className={styles.fieldset}>
          <legend className={styles.legend}>3. What goes on your pages</legend>
          <h3 className={styles.h3}>What you offer, with prices</h3>
          <Rows name="service" items={p.services} max={LIST_MAX.services} addLabel="Add one" blank={{ name: '', text: '', price: '' }} onChange={(v) => set('services', v)} fields={[{ key: 'name', label: 'Name', max: 80 }, { key: 'text', label: 'Short line', max: 200 }, { key: 'price', label: 'Price', max: 30, placeholder: '$25' }]} />
          <h3 className={styles.h3}>Opening hours</h3>
          <Rows name="hours" items={p.hours} max={LIST_MAX.hours} addLabel="Add a line" blank={{ days: '', time: '' }} onChange={(v) => set('hours', v)} fields={[{ key: 'days', label: 'Days', max: 40, placeholder: 'Monday – Friday' }, { key: 'time', label: 'Hours', max: 60, placeholder: '10 am – 6 pm, or Closed' }]} />
          <h3 className={styles.h3}>Questions customers ask</h3>
          <Rows name="question" items={p.faqs} max={LIST_MAX.faqs} addLabel="Add a question" blank={{ q: '', a: '' }} onChange={(v) => set('faqs', v)} fields={[{ key: 'q', label: 'Question', max: 160 }, { key: 'a', label: 'Answer', max: 1500, long: true }]} />
          <h3 className={styles.h3}>What customers say</h3>
          <p className={ui.help}>Copy in reviews you already have, for example from Google. Use only the name the customer agreed to share.</p>
          <Rows name="review" items={p.reviews} max={LIST_MAX.reviews} addLabel="Add a review" blank={{ text: '', name: '' }} onChange={(v) => set('reviews', v)} fields={[{ key: 'text', label: 'What they said', max: 500, long: true }, { key: 'name', label: 'Name', max: 60 }]} />
        </fieldset>

        <fieldset id="launch" className={styles.fieldset}>
          <legend className={styles.legend}>4. Contact and launch</legend>
          <div className={styles.two}>
            {text('email', 'Email for customers', { type: 'email' })}
            {text('phone', 'Phone for customers', { type: 'tel' })}
          </div>
          {text('address', 'Address', { long: true, help: 'Leave empty if customers never come to you.' })}
          <div className={styles.two}>
            {text('instagram', 'Instagram')}
            {text('facebook', 'Facebook')}
          </div>
          {text('website', 'Your current website, if you have one')}
          {text('googleReview', 'Your Google review link', {
            placeholder: 'https://g.page/r/…/review',
            help:
              p.googleReview && normalizeGoogleReview(p.googleReview) === null
                ? 'That is not a Google review link yet. Copy it from your Google Business Profile: “Ask for reviews”.'
                : 'From your Google Business Profile: “Ask for reviews”. We send it to customers after a class, and offer it next to your own reviews.',
          })}
          {text('domain', 'The web address you want', { placeholder: 'yourbusiness.com', help: 'If you already own one, write it here. If not, write the one you would like and we will check it is free.' })}
          {text('notes', 'Anything else', { long: true })}
        </fieldset>

        <div className={styles.doneBar}>
          <p id="gs-status" className={styles.status} role="status" data-tone={status?.tone}>
            {status?.text ?? `${answered} of ${total} questions answered${submittedAt ? '. You already pressed “I’m done”; changes still save.' : '.'}`}
          </p>
          <button type="button" className={ui.primary} onClick={done}>
            I&rsquo;m done
          </button>
        </div>
      </form>
    </div>
  );
}
