'use client';

import LaunchNext from '@/components/admin-ui/LaunchNext';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUUpLeft, CaretRight, Check, CheckCircle, LinkSimple, Eye, EyeSlash, Image as Photo, TextT, WarningCircle } from '@phosphor-icons/react';
import { sectionName, setPath } from '@/lib/builder/ops';
import { focusKey, type Content, type FieldDef, type PageCheck, type PageDoc, type Section, type SectionDefs } from '@/lib/builder/types';
import { isShowing, showLabel } from '@/lib/builder/when';
import Choices from '@/components/admin-ui/Choices';
import { altKeyFor, type FieldEnv } from './Fields';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import css from './SimpleEditor.module.css';

type Patch = (change: (s: Section) => Section, key?: string) => void;

function SectionForm({ section, original, defs, patch, env, now }: {
  original?: Section; section: Section; defs: SectionDefs; patch: Patch; env: FieldEnv; now: string;
}) {
  const [task, setTask] = useState('Words');
  const [position, setPosition] = useState(0);
  const links: ReactNode[] = [];
  const linkLabels: string[] = [];
  const photoLabels: string[] = [];
  const def = defs[section.type];
  const words: ReactNode[] = [];
  const wordLabels: string[] = [];
  const pictures: ReactNode[] = [];
  const ImageField = env.ImageField;
  const timed = showLabel(section.show, now);

  // Work from the existing field definitions. Keep technical fields, structural changes
  // and shared content in the full editor. Use the latest draft even after an upload.
  function fields(list: FieldDef[], content: Content, prefix = '', group = '') {
    for (const f of list) {
      if (f.notWords) continue;
      const path = prefix + f.key;
      const value = content[f.key];
      const label = group + f.label;
      const write = (next: string | boolean) => patch(s => ({ ...s, content: setPath(s.content, path, next) }), path);
      if (f.kind === 'list' && Array.isArray(value)) {
        value.forEach((item, i) => fields(f.fields, item as Content, path + '.' + i + '.', f.itemLabel + ' ' + (i + 1) + ' · '));
      } else if (f.kind === 'toggle') {
        wordLabels.push(label);
        words.push(<label key={path} className={ui.toggle}>{label}
          <span className={ui.switch}><input type="checkbox" role="switch" checked={!!value} onChange={e => write(e.target.checked)} /><span /></span>
        </label>);
      } else if (f.kind === 'image') {
        const alt = altKeyFor(f.key, list);
        const altDef = list.find(x => x.key === alt);
        const change = (url: string, description?: string) => patch(s => {
          let next = setPath(s.content, path, url);
          next = setPath(next, prefix + focusKey(f.key), '');
          // What the old photo showed is not said of a new one.
          if (alt && url !== value) next = setPath(next, prefix + alt, description ?? '');
          return { ...s, content: next };
        });
        photoLabels.push(label);
        pictures.push(<div key={path} className={css.picture}>
          <strong>{label}</strong>
          <ImageField folder={env.folder} value={String(value ?? '')} onChange={change} onPick={change} />
          {alt && altDef?.kind === 'text' && value && <label className={ui.field}>Describe this photo
            <textarea rows={2} className={ui.textarea} maxLength={altDef.max} value={String(content[alt] ?? '')}
              onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest' })}
              onChange={e => {
              const text = e.target.value;
              patch(s => ({ ...s, content: setPath(s.content, prefix + alt, text) }), prefix + alt);
            }} />
          </label>}
        </div>);
      } else if (f.kind === 'link' && value && typeof value === 'object' && !Array.isArray(value) && value.href) {
        const pin = section.type === 'scene' && group ? group.replace(/\D/g, '') : '';
        const name = pin ? 'Link text ' + pin : f.label === 'Opens' || f.label === 'Name links to' ? group + 'Link text' : label + ' text';
        const destination = env.linkSuggestions.find(page => page.href === value.href);
        linkLabels.push(pin && value.label ? String(value.label) : name);
        links.push(<label key={path} className={ui.field}>
          <span>{pin && <span className={css.pin}>{pin}</span>}{pin ? 'Link text on picture' : name}</span>
          <input className={ui.input} aria-label={name} maxLength={40} value={value.label} onChange={e => {
            const text = e.target.value;
            patch(s => ({ ...s, content: setPath(s.content, path + '.label', text) }), path);
          }} />
          <small className={ui.help}>{value.href.startsWith('#') ? 'Jumps to “' + value.href.slice(1).replaceAll('-', ' ') + '” on this page' : 'Opens ' + (destination?.label ?? (value.href === '/' ? 'Home' : value.href))}</small>
        </label>);
      } else if ((f.kind === 'text' || f.kind === 'textarea' || f.kind === 'rich') &&
          (f.inline || f.kind !== 'text' || ['betweenTitle', 'button', 'linkLabel', 'done', 'prefix'].includes(f.key))) {
        const input = { 'aria-label': label, value: String(value ?? ''), maxLength: f.max, required: !!f.required, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => write(e.target.value) };
        wordLabels.push(label);
        // A list may have been rearranged, so never restore a field by its position in a list.
        const previous = !prefix && original?.type === section.type ? original.content[f.key] : undefined;
        words.push(<div key={path}>
          <label className={ui.field}>
            <span>{label}<span className={css.draftLabel}> · Draft wording</span></span>
            {f.kind === 'text' ? <input className={ui.input} {...input} /> : <textarea className={ui.textarea} rows={f.kind === 'rich' ? 6 : 3} {...input} />}
            {input.required && !input.value.trim() && <small role="alert">Add some words here before you publish.</small>}
          </label>
          {typeof previous === 'string' && previous !== input.value && <details className={css.previous}>
            <summary>Compare or restore previous wording</summary>
            <strong>Last site version</strong>
            <p>{previous || 'Previously blank'}</p>
            <button type="button" className={ui.secondary} onClick={() => patch(s => ({ ...s, content: setPath(s.content, path, previous) }))}>
              {previous ? 'Restore to draft' : 'Restore blank field'}
            </button>
          </details>}
        </div>);
      }
    }
  }
  if (!section.shared && def) fields(def.fields, section.content);
  const groups = [
    { name: 'Words', icon: TextT, items: words, labels: wordLabels },
    { name: 'Photos', icon: Photo, items: pictures, labels: photoLabels },
    { name: 'Links', icon: LinkSimple, items: links, labels: linkLabels },
  ].filter(group => group.items.length);
  const active = groups.find(group => group.name === task) ?? groups[0];
  const work = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active?.name !== 'Photos') return;
    const form = work.current;
    const panel = form?.closest('aside');
    const label = form?.querySelector(':scope > div:not([hidden]) > div > label');
    if (!form || !panel || !label) return;
    // Bring the description and the photo into view together, within the editor only.
    const overlap = label.getBoundingClientRect().bottom + 12 - panel.getBoundingClientRect().bottom;
    if (overlap <= 0) return;
    const top = panel.getBoundingClientRect().top;
    const title = panel.querySelector('h2');
    const links = panel.querySelector('button');
    const limit = form.getBoundingClientRect().top - top - 80;
    // On short screens align a whole row below the header, never half a button.
    const offset = links && title && links.getBoundingClientRect().top - top < overlap
      ? Math.max(overlap, title.getBoundingClientRect().top - top - 6)
      : overlap;
    panel.scrollTop += Math.max(0, Math.min(offset, limit));
  }, [active?.name, position]);
  const index = active ? Math.min(position, active.items.length - 1) : 0;
  return (
    <>
      {timed && <p>{timed}</p>}
      {section.hidden ? <p>Hidden from the page. Turn it back on to edit it.</p> : section.shared ? (
        <p>This part appears on several pages. Use Advanced to change them together.</p>
      ) : active ? <>
        {groups.length > 1 && <div role="group" aria-label="What to change" className={css.tabs}>
          {groups.map(({ name, icon: Icon }) => (
            <button key={name} aria-pressed={name === active.name} onClick={() => { setTask(name); setPosition(0); }}>
              <Icon aria-hidden="true" /> {name}
            </button>
          ))}
        </div>}
        <div ref={work} className={css.work} data-pictures={active.name === 'Photos' || undefined}>
          {active.items.length > 1 && <div className={css.pager}>
            <button disabled={!index} onClick={() => setPosition(index - 1)}>Back</button>
            <strong aria-live="polite">{index + 1} of {active.items.length}</strong>
            <button disabled={index === active.items.length - 1} onClick={() => setPosition(index + 1)}>Next <CaretRight /></button>
          </div>}
          {groups.map(group => group.items.map((item, i) => (
            <div key={group.name + i} hidden={group !== active || i !== index}>{item}</div>
          )))}
          {active.labels[index + 1] && <small className={ui.help}>Next · {active.labels[index + 1]}</small>}
        </div>
      </> : section.type === 'menuCard' ? (
        <p>This list updates automatically. To change items or prices, open the admin menu and choose Shop and customers, then Products and prices.</p>
      ) : <p>{def?.required ? 'This part stays on the page.' : 'This part has no words or photos to change here.'} Use Advanced for layout options.</p>}
      {!def?.required && <label className={ui.toggle}>Show this section
        <span className={ui.switch}><input role="switch" type="checkbox" checked={!section.hidden} onChange={() => patch(s => ({ ...s, hidden: !s.hidden }))} /><span /></span>
      </label>}
    </>
  );
}

export function SaveProgress({ backedUp, retrying, paused, pauseRetry }: {
  backedUp: boolean;
  retrying: boolean;
  paused?: boolean;
  pauseRetry?: () => void;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [retrying]);
  return <>
    {backedUp && <span className={seconds >= 4 ? css.localSave : undefined}>✓ Saved in this browser. </span>}
    <strong className={css.saving}>{retrying ? 'Trying again…' : 'Saving…'}</strong>
    {seconds > 0 && <> {seconds}s so far.</>} {seconds >= 4 && <>
      <span className={css.reopen}>{backedUp ? 'Time left unknown. Keep editing or leave with Pages. You can’t cancel a save in progress.' : 'Keep this tab open until your changes are saved.'}</span>
      {!retrying && pauseRetry && <small className={css.slowSave}>
        {paused ? 'This save is still running. Automatic retry skipped for this edit.' :
          <span className={css.retryChoice}>
            If it fails, one retry in 10 seconds if you stay.
            <button type="button" onClick={pauseRetry}>Skip automatic retry</button>
          </span>}
      </small>}
    </>}
  </>;
}

function RetryCountdown() {
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    const deadline = Date.now() + 10000;
    const timer = setInterval(() => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className={css.localSave}>We’ll retry once in {seconds} {seconds === 1 ? 'second' : 'seconds'} if you stay.</span>;
}

interface Props {
  doc: PageDoc;
  defs: SectionDefs;
  env: FieldEnv;
  now: string;
  name: string;
  siteName?: string;
  offline?: boolean;
  offlineMessage?: string;
  autoRetry: boolean;
  paused: boolean;
  pauseRetry: () => void;
  canPauseSaveRetry: boolean;
  backedUp: boolean;
  viewResult: boolean;
  keptStyle: boolean;
  receiptChanges: string;
  receipt: { text: string; href: string | null } | null;
  sectionLock: string | null;
  publishPageOnly?: () => void;
  homeOnly: boolean;
  previewHomeOnly: (homeOnly: boolean) => void;
  showResult: () => void;
  changes: string[];
  lookDescription?: string;
  currentLook?: string;
  previousNames: (string | undefined)[];
  changedIds: Set<string>;
  addSection: () => void;
  editorMode: ReactNode;
  backLabel: string;
  leave: () => void;
  selected: Section | null;
  original?: Section;
  openStyle?: () => void;
  stylePanel: ReactNode;
  closeStyle: () => void;
  choose: (id: string | null) => void;
  patch: Patch;
  undo?: () => void;
  preview: boolean;
  returnMode: 'Guided editor' | 'Full canvas' | 'Advanced' | 'Page editor';
  setPreview: (on: boolean) => void;
  frame: ReactNode;
  status: string;
  failed: boolean;
  retry: () => void;
  publish: () => void;
  publishing: boolean;
  unpublished: boolean;
  warnings: PageCheck[];
  fixLabel: string;
  openChecks: () => void;
  scheduled?: string;
  shared: boolean;
  top?: number;
  sample: boolean;
}

export default function SimpleEditor(p: Props) {
  const { selected, doc, defs, preview } = p;
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [moreFields, setMoreFields] = useState(false);
  const previewBox = useRef<HTMLDivElement>(null);
  const previewChoices = useRef<HTMLDivElement>(null);
  const styleButton = useRef<HTMLButtonElement>(null);
  const styleWasOpen = useRef(!!p.stylePanel);
  const editingStyle = !!p.stylePanel;
  useEffect(() => {
    if (styleWasOpen.current && !editingStyle) styleButton.current?.focus();
    styleWasOpen.current = editingStyle;
  }, [editingStyle]);
  // Look at the last control rather than the scroll padding beneath it.
  // An expanded photo picker or a taller description can push it below the fold.
  useEffect(() => {
    const area = panel.current;
    if (!area || !selected?.id || editingStyle) return;
    const measure = () => {
      const last = area.lastElementChild;
      const below = last && last.getBoundingClientRect().bottom > area.getBoundingClientRect().bottom + 1;
      setMoreFields(!!below);
    };
    const resize = new ResizeObserver(() => {
      // The save notes below take room from the panel: what is being typed in stays in sight.
      if (area.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: 'nearest' });
      measure();
    });
    resize.observe(area);
    for (const child of area.children) resize.observe(child);
    area.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      resize.disconnect();
      area.removeEventListener('scroll', measure);
    };
  }, [preview, selected?.id, editingStyle]);
  const sectionNames = doc.sections.map(s => sectionName(s, defs));
  const [lastSection, setLastSection] = useState(0);
  const finishSection = () => {
    setLastSection(doc.sections.findIndex(s => s.id === selected?.id));
    p.choose(null);
  };
  const finished = p.keptStyle || (!p.viewResult && !p.unpublished && p.status.startsWith('Published'));
  const saving = p.status === 'Saving…' || p.status === 'Saving again…';
  const offlineUpdate = p.offline && !p.sample;
  const empty = !doc.sections.some(s => isShowing(s, p.now));
  const step = finished && preview ? 3 : preview ? 2 : selected || p.stylePanel ? 1 : 0;
  const tracker = (
    <ol className={css.steps} aria-label="Page editing">
      {['Choose', 'Edit', 'Review'].map((label, i) => <li key={label} aria-current={i === step ? 'step' : undefined}>
        <span>{i < step ? <Check weight="bold" aria-label="Done" /> : i + 1}</span>{label}
      </li>)}
    </ol>
  );
  const warning = empty || p.warnings.length > 0;
  const reviewing = preview && !finished;
  const canCompare = !!p.publishPageOnly;
  const before = p.currentLook?.split(' · ');
  const after = p.lookDescription?.split(' · ');
  const changedStyle = after?.filter((part, i) => part !== before?.[i]).join(' · ').replace(/ preset(?= ·|$)/, ' colors');
  const differences = before?.length === 3 && after?.length === 3
    ? ['Colors', 'Fonts', 'Buttons'].flatMap((label, index) => {
        const clean = (value: string) => value.replace(/ (colors|buttons|fonts)$/, '').replace(/^Pill$/, 'Rounded');
        return before[index] === after[index] ? [] : [label + ' · ' + clean(before[index]) + ' → ' + clean(after[index])];
      }) : [];
  const [scrollAction, setScrollAction] = useState<'more' | 'top' | null>(null);
  useEffect(() => {
    if (!reviewing) return;
    const frame = previewBox.current?.querySelector('iframe');
    if (!frame) return;
    let detach: (() => void) | undefined;
    const observe = () => {
      detach?.();
      const win = frame.contentWindow;
      const body = frame.contentDocument?.body;
      const page = frame.contentDocument?.scrollingElement;
      if (!win || !body || !page) return;
      const update = () => {
        const end = page.scrollHeight - page.clientHeight;
        setScrollAction(end < 2 ? null : page.scrollTop >= end - 1 ? 'top' : 'more');
      };
      const resize = new ResizeObserver(update);
      resize.observe(body);
      resize.observe(frame);
      win.addEventListener('scroll', update, { passive: true });
      update();
      detach = () => {
        resize.disconnect();
        win.removeEventListener('scroll', update);
      };
    };
    observe();
    frame.addEventListener('load', observe);
    return () => {
      frame.removeEventListener('load', observe);
      detach?.();
    };
  }, [reviewing]);
  const scrollPreview = () => {
    const win = previewBox.current?.querySelector('iframe')?.contentWindow;
    if (!win) return;
    win.scrollTo({ top: scrollAction === 'top' ? 0 : win.scrollY + win.innerHeight * 0.8, behavior: 'instant' });
  };
  const logoChange = doc.logo === undefined ? '' : doc.logo ? 'New logo at the top' : 'Your business name instead of a logo';
  const pageOnly = canCompare && p.homeOnly;
  const currentStyle = before?.[0]?.replace(/ (colors|preset)$/, '') || 'Unchanged';
  const draftStyle = after?.[0]?.replace(/ (colors|preset)$/, '') || 'Draft';
  const deferredStyle = (after?.[0] || 'Your new style') + ' stays in draft.';
  const scope = pageOnly ? 'Home only' : doc.look ? (p.changes.length ? p.name + ' and style for all pages' : 'site style') : p.name;
  const action = p.offline && !p.sample ? 'Update' : 'Publish';
  const confirmLabel = warning ? action + (canCompare ? ' ' + scope : '') + ' anyway' : doc.look ? action + ' ' + scope :
    offlineUpdate ? 'Update page' : 'Publish now';
  return (
    <div data-page-editor="" className={css.editor} data-preview={preview || undefined} style={{ top: p.top ?? 0 }}>
      <header className={css.bar}>
        {!(preview && finished) && <button className={css.plain} disabled={p.publishing} onClick={reviewing ? () => p.setPreview(false) : p.leave}>
          <ArrowLeft aria-hidden /> {reviewing ? <span>Back to editing<small aria-hidden className={css.returnMode}>{p.returnMode}</small></span> : p.backLabel}
        </button>}
        {preview ? <h1>{p.name}{reviewing && <small className={css.previewLabel}>Private preview</small>}</h1> : p.editorMode}
        {preview && (!reviewing || p.returnMode === 'Guided editor') && tracker}
        {!preview && <button className={css.plain} disabled={!p.undo} onClick={p.undo}><ArrowUUpLeft /> Undo</button>}
      </header>
      {!preview && <aside ref={panel} className={css.panel} key={p.stylePanel ? 'style' : selected?.id ?? 'list'}>
        {tracker}
        {p.stylePanel ? <>
          <button className={css.plain} onClick={p.closeStyle}><ArrowLeft /> All sections</button>
          {p.stylePanel}
        </> : selected ? <>
          <div className={css.sectionHeading}>
            <button className={css.plain} onClick={finishSection}><ArrowLeft /> All sections</button>
            <h2>{sectionName(selected, defs)}</h2>
          </div>
          {p.changedIds.has(selected.id) && !saving && !p.failed && <small className={css.changed}>✓ Changed in draft</small>}
          {p.sectionLock ? <p role="note">{p.sectionLock}</p> : <SectionForm section={selected} original={p.original} defs={defs} patch={p.patch} env={p.env} now={p.now} />}
        </> : <>
          <h2>Which part of the page?</h2>
          <p>{doc.sections.length ? <>Choose a section to edit.<span className={css.directTip}> You can also type here on the page.</span> {p.sample ? 'Visitors can’t see your draft.' : 'Edits save for your team only.'}</> : 'Start by adding a section.'}</p>
          <Choices noun="sections" initialIndex={lastSection} labels={sectionNames} upcoming={sectionNames}>
            {doc.sections.map((s, index) => <button key={s.id} className={css.row} onClick={() => p.choose(s.id)}>
              <strong>{sectionNames[index]}</strong>
              {p.changedIds.has(s.id) && <small className={css.changed}>Changed</small>}
              {s.hidden ? <><EyeSlash /><small>Hidden</small></> : <CaretRight />}
            </button>)}
          </Choices>
          <div className={css.pageTools}>
            <button className={css.advanced} onClick={p.addSection}>Add section</button>
            {p.openStyle && <button ref={styleButton} className={css.advanced} onClick={p.openStyle}
              aria-labelledby="style-name" aria-describedby="style-reach">
              <span><span id="style-name">Site style</span><small id="style-reach">All pages</small></span>
            </button>}
          </div>
        </>}
      </aside>}
      {preview && finished && <section className={css.receipt} aria-labelledby="published-title">
        <div>
          <CheckCircle aria-hidden="true" weight="fill" size={56} />
          <h2 id="published-title">{p.sample ? 'Sample updated' : p.offline ? p.name + ' updated · Site still offline' : p.name + ' published' + (p.siteName ? ' on ' + p.siteName : '')}</h2>
          {!p.sample && p.receiptChanges && <strong className={css.receiptChanges}>{p.receiptChanges}</strong>}
          {p.sample ? <p>Only the sample in this tab has changed.</p> : p.offline ? <>
            <p>{p.siteName && p.siteName + ' · '}{p.offlineMessage ? 'Visitors see this message.' : 'Visitors see your offline message until you go live.'}</p>
            {p.offlineMessage && <blockquote className={css.offlineMessage}>{p.offlineMessage}</blockquote>}
          </> : <p>{p.receipt?.text ?? 'Published.'}</p>}
          <button className={ui.primary} onClick={p.leave}>Done editing · Back to {p.backLabel}</button>
          <div className={css.followUp}>
            {p.receipt?.href && <a className={css.textAction} href={p.receipt.href} target="_blank" rel="noopener noreferrer" title={p.receipt.href}>View live page</a>}
            {p.fixLabel && <button type="button" className={css.textAction} onClick={p.openChecks}>{p.fixLabel}</button>}
            {p.returnMode !== 'Guided editor' && <button type="button" className={css.textAction} onClick={() => p.setPreview(false)}>Edit</button>}
            {p.keptStyle && <p>{draftStyle} is still a draft. The other pages haven’t changed.</p>}
            <button className={css.textAction} onClick={p.showResult}><Eye aria-hidden /> {p.keptStyle ? 'Preview ' + (after?.[0]?.replace(/ preset$/, '') || 'style') + ' draft' : p.offline ? 'Preview privately' : 'Preview page'}</button>
          </div>
          {offlineUpdate && <div className={css.launchArea}><LaunchNext /></div>}
        </div>
      </section>}
      <div ref={previewBox} className={css.preview} hidden={preview && finished}>
        {preview && empty && <p role="status">No sections are visible right now. Choose Edit to show a section.</p>}
        {p.frame}
      </div>
      {reviewing && canCompare && <div className={css.scopeBar}>
        <div id="preview-scope">
          <strong>What to update</strong>
          <span className="sr-only" aria-live="polite">{pageOnly ? 'Current style · ' + currentStyle : 'New style · ' + draftStyle}</span>
        </div>
        <div ref={previewChoices} className={css.scopeSwitch} role="group" aria-labelledby="preview-scope">
          <button type="button" aria-pressed={pageOnly} disabled={p.publishing} onClick={() => p.previewHomeOnly(true)}
            aria-labelledby="scope-home" aria-describedby="scope-current">
            <span><b id="scope-home">Home only</b><small id="scope-current">Keep {currentStyle}. {draftStyle} stays in draft.</small></span>
          </button>
          <button type="button" aria-pressed={!pageOnly} disabled={p.publishing} onClick={() => p.previewHomeOnly(false)}
            aria-labelledby="scope-all" aria-describedby="scope-draft">
            <span><b id="scope-all">Home + style</b><small id="scope-draft">All pages get {(changedStyle || draftStyle).replace('Pill buttons', 'rounded buttons')}</small></span>
          </button>
        </div>
      </div>}
      <footer className={preview && finished && p.status === 'Published.' ? css.announcer : css.actions}>
        {!preview && selected && !editingStyle && moreFields && !p.unpublished && !saving && !p.failed ? (
          <button className={css.moreFields} type="button" onClick={() => {
            const area = panel.current;
            if (area) area.scrollBy({ top: area.clientHeight * 0.75 });
          }}>More below ↓</button>
        ) : <span role="status" aria-live="polite" data-failed={p.failed || undefined}>
          {reviewing && !canCompare && p.unpublished && !p.failed && !saving && p.changes.length > 0 &&
            <>
              {!doc.look && p.previousNames[0] && <small className={css.previewChange}>Before · {p.previousNames[0]}</small>}
              <strong className={css.previewChange}>{doc.look ? p.name : p.previousNames[0] ? 'Now' : 'Changed'} · {p.changes[0]}{p.changes.length > 1 && ' and ' + (p.changes.length - 1) + ' more'}</strong>
            </>}
          {reviewing && p.unpublished && !p.failed && !saving && logoChange && <strong className={css.siteChange}>All pages · {logoChange}</strong>}
          {reviewing && p.unpublished && !p.failed && !saving && doc.look && !canCompare &&
            <strong className={css.siteChange}>All pages · {after?.[0] || 'New site style'}</strong>}
          {p.failed ? <>
            <strong data-local-copy={p.backedUp || undefined}><WarningCircle aria-hidden="true" size={20} weight="fill" className={css.saveWarning} />{p.backedUp ? 'Saved in this browser only. Couldn’t save online.' : 'Save interrupted. Keep this tab open.'}</strong>{' '}
            {p.autoRetry ? <RetryCountdown /> : p.paused ? 'Automatic retry skipped for this edit. Try saving again when ready.' : p.status}
            {p.backedUp && <small className={css.reopen}>
              Open {p.name} from {p.backLabel} in this browser to retry.
            </small>}
          </> :
            saving ? p.sample ? 'Saving in this tab…' : <SaveProgress backedUp={p.backedUp} retrying={p.status === 'Saving again…'}
              paused={p.paused} pauseRetry={p.canPauseSaveRetry ? p.pauseRetry : undefined} /> :
            finished ? <strong>✓ {offlineUpdate && p.status === 'Published.' ? 'Page updated.' : p.status}</strong> :
            preview && offlineUpdate && p.status.startsWith('Draft saved.') ? 'Your site will stay offline.' :
            p.status}
        </span>}
        {p.failed ? <div className={css.recoveryActions}>
          <button className={ui.primary} onClick={p.retry} aria-label="Retry now"
            aria-describedby={p.autoRetry ? 'retry-effect' : undefined}>
            Retry now
            {p.autoRetry && <span className="sr-only" id="retry-effect">Start the scheduled retry now</span>}
          </button>
          {p.autoRetry && <button className={css.plain} onClick={p.pauseRetry}>Skip automatic retry</button>}
          {!preview && p.backedUp && <button className={css.plain} onClick={() => p.setPreview(true)}
            aria-label="Preview privately" aria-describedby={p.autoRetry ? 'preview-retry' : undefined}>
            Preview privately{p.autoRetry && <span className="sr-only" id="preview-retry">Keeps automatic retry on</span>}
          </button>}
        </div> :
        preview && finished ? null : preview && !p.unpublished ? <>
          <button className={ui.primary} onClick={p.leave}>Back to {p.backLabel}</button>
        </> : preview ? <>
          <button className={ui.primary} disabled={p.publishing || saving} onClick={() => dialog.current?.showModal()}>{canCompare ? (pageOnly ? 'Review Home only' : 'Review Home + style') : offlineUpdate ? 'Review update' : 'Publish'}</button>
        </> : <button className={!p.unpublished || saving ? ui.secondary : ui.primary} onClick={() => p.setPreview(true)}><Eye /> {p.unpublished && !saving ? offlineUpdate ? 'Preview update' : 'Preview & publish' : 'Preview'}</button>}
        {reviewing && scrollAction && <button type="button" className={css.morePage} onClick={scrollPreview}
          aria-label={scrollAction === 'top' ? 'Back to top of preview' : 'See more of this page'}>
          {scrollAction === 'top' ? 'Back to top ↑' : 'More of page ↓'}
        </button>}
      </footer>
      <dialog className={css.confirm} ref={dialog} aria-labelledby="publish-question">
        <h2 id="publish-question">{p.sample ? 'Try publishing?' : canCompare && !pageOnly ? action + ' Home and change the style of every page?' : action + ' ' + scope + '?'}</h2>
        {!!p.changes.length && <div><strong>{doc.look ? p.name + ' page changes' : 'In this update'}</strong><ul className={css.changes}>{p.changes.map((change,i) => <li key={i}>{p.previousNames[i] ? <>
          <div>Before · {p.previousNames[i]}</div>
          <strong>Now · {change}</strong>
        </> : change}</li>)}</ul></div>}
        {pageOnly && <div><strong>Keep the current site style</strong>
          {before && <p>{before.filter((value, i) => value !== after?.[i]).join(' · ') || p.currentLook}</p>}
          <p>{deferredStyle}</p></div>}
        {logoChange && <div><strong>All pages · Logo</strong><p>{logoChange}</p></div>}
        {!pageOnly && doc.look && <div><strong>All pages{canCompare && ' · Site style'}</strong>
          {differences.length ? differences.map(change => <p key={change}>{change}</p>) : <>
            {p.currentLook && <p>Before · {p.currentLook}</p>}
            <p>Now · {p.lookDescription || 'New site style'}</p>
          </>}
        </div>}
        <p>{p.sample ? 'This only changes the sample in this tab.' : p.offline ? p.siteName + ' will stay offline. Visitors see your offline message until you go live.' : 'This replaces the page visitors see with your draft.'}</p>
        {doc.policy && <p>This also updates your privacy policy.</p>}
        {p.scheduled && <p>Your scheduled version will replace this page on {p.scheduled}.</p>}
        {p.shared && <p>Shared sections have separate drafts. Publish those in Advanced.</p>}
        {empty && <p className={css.warning}>Visitors won’t see any sections on this page right now.</p>}
        {p.warnings.map(c => <p key={c.id} className={css.warning}>{c.text}</p>)}
        <div className={css.tabs} data-site-style={!!doc.look || undefined}>
          {p.fixLabel && <button type="button" className={ui.primary} onClick={() => {
            dialog.current?.close();
            p.openChecks();
          }}>Fix first</button>}
          <button className={warning ? ui.secondary : ui.primary} disabled={p.publishing} onClick={() => {
            dialog.current?.close();
            if (pageOnly) p.publishPageOnly?.();
            else p.publish();
          }}>{confirmLabel}</button>
          <button type="button" className={warning && !p.fixLabel ? ui.primary : ui.secondary} onClick={() => {
            dialog.current?.close();
            if (canCompare) {
              previewChoices.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
            } else {
              p.setPreview(false);
            }
          }}>{canCompare ? 'Back to preview' : 'Keep editing'}</button>
        </div>
      </dialog>
    </div>
  );
}
