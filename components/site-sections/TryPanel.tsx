'use client';

// The editor's Try it panel (lib/try-tests.ts): start a test of a second version of one section, read how it is
// going in one plain sentence, and keep A or B. Nothing switches on its own.
import { useEffect, useRef, useState } from 'react';
import type { PanelContext } from '@/components/builder/Editor';
import { Field } from '@/components/builder/Fields';
import { focusKey, type FieldValue, type Section } from '@/lib/builder/types';
import type { TryOverview, TryTestView } from '@/lib/try-admin';
import { SECTION_DEFS } from './defs';
import styles from './TryPanel.module.css';

/** Version B while the owner writes it, before the test starts. */
export interface TryDraft {
  sectionId: string;
  name: string;
  a: Section;
  b: Section;
}

/** Said under the numbers: clicks can be sent by a script (only up to the page loads), and nothing switches on its own. */
export const NOT_PEOPLE = 'These numbers count clicks, not people, and can’t rule out someone gaming them.';

const ENDED: Record<string, string> = { kept_a: 'Kept A', kept_b: 'Kept B', stopped: 'Stopped' };

function day(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Numbers({ t }: { t: TryTestView }) {
  const row = (v: 'a' | 'b', label: string) => (
    <tr>
      <th scope="row">
        <span className={styles.badge} data-v={v}>{v.toUpperCase()}</span> {label}
      </th>
      <td>{t.counts[v].views.toLocaleString('en-US')}</td>
      <td>{t.counts[v].clicks.toLocaleString('en-US')}</td>
      <td>{t.rates[v]}</td>
    </tr>
  );
  return (
    <table className={styles.numbers}>
      <caption className="sr-only">Page views and clicks for each version</caption>
      <thead>
        <tr>
          <th scope="col">Version</th>
          <th scope="col">Views</th>
          <th scope="col">Clicks</th>
          <th scope="col">Rate</th>
        </tr>
      </thead>
      <tbody>
        {row('a', 'as it was')}
        {row('b', 'new')}
      </tbody>
    </table>
  );
}

export default function TryPanel({
  ctx,
  data,
  error,
  draft,
  setDraft,
  previewB,
  setPreviewB,
  act,
}: {
  ctx: PanelContext;
  data: TryOverview | null;
  error: string;
  draft: TryDraft | null;
  setDraft: (d: TryDraft | null) => void;
  previewB: boolean;
  setPreviewB: (v: boolean) => void;
  /** Sends a change to the server; returns an error sentence or null. */
  act: (body: { start?: { sectionId: string; b: Pick<Section, 'content' | 'layout'> }; end?: { id: number; action: 'keep-a' | 'keep-b' | 'stop' } }) => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Starting, ending or cancelling swaps the whole panel, and the button pressed goes with it. The keyboard goes on to
  // what replaced it: the sentence saying what happened, B's heading, or the panel's own heading.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const bRef = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<'note' | 'b' | 'title' | null>(null);
  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    const el = want === 'note' ? (noteRef.current ?? titleRef.current) : want === 'b' ? bRef.current : titleRef.current;
    if (!el) return;
    focusNext.current = null;
    el.focus();
  });

  const run = async (body: Parameters<typeof act>[0], done: string) => {
    setBusy(true);
    setNote(null);
    const problem = await act(body);
    setBusy(false);
    setNote(problem ? { tone: 'error', text: problem } : { tone: 'ok', text: done });
    focusNext.current = 'note';
    return !problem;
  };

  const head = (
    <div className={styles.head}>
      <h2 className={styles.title} ref={titleRef} tabIndex={-1}>Try it</h2>
    </div>
  );
  const status = note && (
    <p ref={noteRef} tabIndex={-1} className={styles.note} data-tone={note.tone} role={note.tone === 'error' ? 'alert' : 'status'}>
      {note.text}
    </p>
  );
  const previewToggle = (
    <label className={styles.check}>
      <input type="checkbox" checked={previewB} onChange={(e) => setPreviewB(e.target.checked)} />
      Show B on the preview
    </label>
  );

  if (!data) {
    return (
      <div className={styles.panel}>
        {head}
        <p className={styles.help} role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p>
      </div>
    );
  }

  // ── A test is running ──
  const t = data.running;
  if (t) {
    return (
      <div className={styles.panel}>
        {head}
        <div className={styles.card}>
          <p className={styles.kicker}>Testing since {day(t.startedAt)}</p>
          <p className={styles.section}>{t.sectionName}</p>
          <Numbers t={t} />
          <div className={styles.verdict} aria-live="polite">
            <p className={styles.headline}>{t.headline}</p>
            <p className={styles.help}>{t.detail}</p>
            {t.lately && <p className={styles.help}>{t.lately}</p>}
          </div>
          <p className={styles.help}>{NOT_PEOPLE}</p>
        </div>
        {previewToggle}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() => {
              if (!window.confirm(`Keep B? It replaces A in the published page, and the test ends. History can bring A back.`)) return;
              void run({ end: { id: t.id, action: 'keep-b' } }, 'B is on the page now (Home within a minute). The test has ended.').then((ok) => { if (ok) void ctx.reloadPreview(); });
            }}
          >
            Keep B
          </button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => void run({ end: { id: t.id, action: 'keep-a' } }, 'A stays. The test has ended.')}>
            Keep A
          </button>
          <button
            type="button"
            className={styles.quiet}
            disabled={busy}
            onClick={() => {
              if (!window.confirm('Stop the test? A stays on the page. The numbers are kept for 90 days.')) return;
              void run({ end: { id: t.id, action: 'stop' } }, 'Test stopped. A stays on the page.');
            }}
          >
            Stop test
          </button>
        </div>
        {status}
        <p className={styles.help}>Stop the test to edit this section. The rest of the page can change and publish as usual.</p>
        <HowItWorks />
        <Ended tests={data.ended} />
      </div>
    );
  }

  // ── Writing version B ──
  if (draft) {
    const def = SECTION_DEFS[draft.b.type];
    const setContent = (key: string, v: FieldValue, extra: Record<string, FieldValue> = {}) =>
      setDraft({ ...draft, b: { ...draft.b, content: { ...draft.b.content, [key]: v, ...extra } } });
    return (
      <div className={styles.panel}>
        {head}
        <h3 className={styles.bHead} ref={bRef} tabIndex={-1} data-try-b-head>
          <span className={styles.kicker}>Version B of</span>
          <span className={styles.section}>{draft.name}</span>
        </h3>
        <p className={styles.help}>Change one thing you want to try. A stays as it is. You can also type on the preview while B shows there.</p>
        {previewToggle}
        <section className={styles.fields} aria-label="Version B">
          {def?.fields.map((f) => (
            <Field
              key={f.key}
              def={f}
              value={draft.b.content[f.key]}
              env={ctx.fieldEnv}
              onChange={(v) => setContent(f.key, v, f.kind === 'image' ? { [focusKey(f.key)]: '' } : {})}
              focus={draft.b.content[focusKey(f.key)]}
              onFocus={(v) => setContent(focusKey(f.key), v)}
            />
          ))}
        </section>
        <Ideas ideas={data.ideas} />
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() =>
              void run({ start: { sectionId: draft.sectionId, b: { content: draft.b.content, layout: draft.b.layout } } }, 'The test is running. Each visit now shows A or B at random.').then((ok) => {
                if (ok) setDraft(null);
              })
            }
          >
            Start test
          </button>
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={() => {
              focusNext.current = 'title';
              setDraft(null);
            }}
          >
            Cancel
          </button>
        </div>
        {status}
        <HowItWorks />
      </div>
    );
  }

  // ── No test: pick a section ──
  const open = data.sections.filter((s) => !s.problem);
  return (
    <div className={styles.panel}>
      {head}
      <p className={styles.help}>
        Try a second version of one section, like a different headline, photo or button, and see which gets more clicks. Visitors see A or B at random.
        Nothing changes until you choose.
      </p>
      {data.blocked ? (
        <p className={styles.note}>{data.blocked}</p>
      ) : open.length === 0 ? (
        <p className={styles.note}>None of this page’s published sections can be tried. Sections with your own words or photos can.</p>
      ) : (
        <ul className={styles.list}>
          {data.sections.map((s) => (
            <li key={s.id} className={styles.row}>
              <span className={styles.rowName}>{s.name}</span>
              {s.problem ? (
                <span className={styles.rowWhy}>{s.problem}</span>
              ) : (
                <button
                  type="button"
                  className={styles.rowBtn}
                  onClick={() => {
                    setNote(null);
                    focusNext.current = 'b';
                    setDraft({ sectionId: s.id, name: s.name, a: s.section, b: { id: s.section.id, type: s.section.type, content: { ...s.section.content }, layout: { ...s.section.layout } } });
                    setPreviewB(true);
                  }}
                >
                  Try another version<span className="sr-only">: {s.name}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {status}
      <Ideas ideas={data.ideas} />
      <Ended tests={data.ended} />
    </div>
  );
}

function Ideas({ ideas }: { ideas: TryOverview['ideas'] }) {
  return (
    <div className={styles.ideas}>
      <h3 className={styles.groupTitle}>Things to try</h3>
      <ul>
        {ideas.map((i) => (
          <li key={i.title}>
            <strong>{i.title}.</strong> {i.text}
          </li>
        ))}
      </ul>
      <p className={styles.help}>Ideas only. Nothing is filled in for you.</p>
    </div>
  );
}

function HowItWorks() {
  return (
    <details className={styles.how}>
      <summary>How it is counted</summary>
      <p>
        Each visit shows A or B at random. A click is any link or button pressed during that visit, counted once. Nothing is stored in
        visitors’ browsers and nothing about who they are is kept: only daily totals, deleted 90 days after the test ends.
      </p>
      <p>
        The result stays honest however often you look: it names a winner only when a gap that big would happen by chance less than 1
        time in 20.
      </p>
    </details>
  );
}

function Ended({ tests }: { tests: TryTestView[] }) {
  if (!tests.length) return null;
  return (
    <div className={styles.ended}>
      <h3 className={styles.groupTitle}>Earlier tests</h3>
      {tests.map((t) => (
        <div key={t.id} className={styles.card}>
          <p className={styles.kicker}>
            {ENDED[t.status] ?? 'Ended'} · {day(t.endedAt)}
          </p>
          <p className={styles.section}>{t.sectionName}</p>
          <Numbers t={t} />
          <p className={styles.help}>{t.headline}</p>
          {t.lately && <p className={styles.help}>{t.lately}</p>}
          <p className={styles.help}>{NOT_PEOPLE}</p>
        </div>
      ))}
      <p className={styles.help}>Numbers are kept for 90 days after a test ends.</p>
    </div>
  );
}
