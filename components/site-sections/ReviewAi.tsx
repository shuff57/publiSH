'use client';

import { useId, useState, type ReactNode } from 'react';
import { Sparkle } from '@phosphor-icons/react';
import { REVIEW_BATCH, REVIEW_IMAGE_MAX, REVIEW_SEARCH_DESCRIPTION_MAX, hasReviewPlaceholder, type ReviewItem, type ReviewResult } from '@/lib/ai/review-types';
import editorStyles from '@/components/builder/Editor.module.css';
import styles from './PageEditor.module.css';
import { canApplyReviewSuggestion, reviewAnswerDetails, reviewQuestionKey, type DraftSuggestion, type ReviewAnswers, type ReviewQuestion, type ReviewTarget } from './review-fixes';

async function reviewImage(src: string) {
  const url = new URL(src, window.location.origin);
  if (url.origin !== window.location.origin && url.protocol !== 'https:') throw new Error('Photo unavailable');
  const image = new Image();
  if (url.origin !== window.location.origin) image.crossOrigin = 'anonymous';
  image.src = url.href;
  await image.decode();
  const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Photo unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const full = canvas.toDataURL('image/jpeg', 0.76);
  const compact = full.length <= REVIEW_IMAGE_MAX ? full : canvas.toDataURL('image/jpeg', 0.5);
  if (compact.length > REVIEW_IMAGE_MAX) throw new Error('Photo too large');
  return compact;
}

async function requestItem(target: ReviewTarget, index: number, answers: ReviewAnswers): Promise<ReviewItem> {
  const id = String(index);
  if (target.kind === 'photo') return { id, kind: target.kind, image: await reviewImage(target.image) };
  if (target.kind === 'copy') {
    return { id, kind: target.kind, label: target.label, sample: target.sample, max: target.max, details: reviewAnswerDetails(target, answers) };
  }
  if (target.kind === 'search') {
    return { id, kind: target.kind, finding: target.finding, words: target.words, terms: target.terms, current: target.current };
  }
  return { id, kind: target.kind, finding: target.finding.slice(0, 600) };
}

function fallback(target: ReviewTarget): DraftSuggestion {
  if (target.kind === 'copy') {
    return { target, text: `[[Add details for ${target.subject.replace(/[\[\]]/g, '').slice(0, Math.max(0, target.max - 22))}]]` };
  }
  if (target.kind === 'guide') return { target, text: target.finding };
  if (target.kind === 'search') return { target, text: '' };
  const finding = 'Open this photo in the editor and write a short description of what is visible.';
  return { target: { kind: 'guide', label: target.label, finding, findingId: target.findingId }, text: finding };
}

export type RenderReviewFindings = (suggestionFor: (findingId: string) => ReactNode) => ReactNode;

export default function ReviewAi({
  label, targets, facts = '', answers = {}, onApply, onReview, renderFindings, renderFollowUp,
}: {
  label: string;
  targets: ReviewTarget[];
  facts?: string;
  answers?: ReviewAnswers;
  onApply?: (suggestions: DraftSuggestion[]) => void;
  onReview?: (questions: ReviewQuestion[], reviewed: ReviewTarget[]) => void;
  renderFindings?: RenderReviewFindings;
  renderFollowUp?: (submit: (answers: ReviewAnswers, answered: ReadonlySet<string>) => void, busy: boolean) => ReactNode;
}) {
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [savingSearch, setSavingSearch] = useState(false);
  const [notice, setNotice] = useState('');
  const [suggestions, setSuggestions] = useState<DraftSuggestion[]>([]);
  const guidance = !onApply && !targets.some(({ kind }) => kind === 'search');
  const shown = suggestions.length > 0;
  const readyToApply = suggestions.filter(canApplyReviewSuggestion);
  const hasPlaceholders = suggestions.some(({ text, target }) => target.kind === 'copy' && hasReviewPlaceholder(text));

  async function generate(nextAnswers = answers, answered?: ReadonlySet<string>) {
    const selected = answered ? targets.filter((target) => target.kind === 'copy' && answered.has(reviewQuestionKey(target))) : targets;
    if (busy || !selected.length) return;
    setBusy(true);
    setNotice('');
    if (!answered) setSuggestions([]);
    const drafted = new Map<ReviewTarget, DraftSuggestion>();
    const questions: ReviewQuestion[] = [];
    const reviewed: ReviewTarget[] = [];
    let unreadable = 0;
    let failure = '';
    try {
      for (let i = 0; i < selected.length; i += REVIEW_BATCH) {
        const batch = selected.slice(i, i + REVIEW_BATCH);
        const ready = await Promise.allSettled(batch.map((target, index) => requestItem(target, index, nextAnswers)));
        const items = ready.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
        unreadable += batch.length - items.length;
        if (!items.length) continue;
        const res = await fetch('/api/admin/ai/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ facts: items.some((item) => item.kind === 'copy' || item.kind === 'search') ? facts : '', items }),
        });
        const json = await res.json().catch(() => null) as { success?: boolean; data?: ReviewResult; error?: string } | null;
        if (!res.ok || !json?.success || !json.data) {
          const message = json?.error || 'Could not get suggestions. Try again.';
          failure = message;
          if (res.status !== 422) break;
          continue;
        }
        reviewed.push(...items.map(({ id }) => batch[Number(id)]));
        for (const { id, text, draft } of json.data.needsInput) {
          const target = batch[Number(id)];
          if (target?.kind === 'copy') {
            questions.push({ target, text: text || target.subject });
            if (draft) drafted.set(target, { target, text: draft });
          }
        }
        for (const { id, text } of json.data.suggestions) {
          const target = batch[Number(id)];
          if (target) drafted.set(target, { target, text, skip: target.kind === 'photo' && target.optional });
        }
      }
    } catch {
      failure = 'Could not reach AI. Try again.';
    } finally {
      setBusy(false);
    }
    onReview?.(questions, reviewed);
    if (answered) {
      setSuggestions((current) => {
        const replacements = new Map(reviewed.flatMap((target) => target.kind === 'copy'
          ? [[reviewQuestionKey(target), drafted.get(target) ?? fallback(target)] as const]
          : []));
        const updated = current.map((item) => {
          if (item.target.kind !== 'copy') return item;
          const key = reviewQuestionKey(item.target);
          const replacement = replacements.get(key);
          replacements.delete(key);
          return replacement ?? item;
        });
        return [...updated, ...replacements.values()];
      });
    } else setSuggestions(selected.map((target) => drafted.get(target) ?? fallback(target)));
    setNotice([
      unreadable ? `AI couldn’t open ${unreadable === 1 ? 'one photo' : `${unreadable} photos`}.` : '',
      failure ? `${failure} The review includes a starting point for every flag.` : '',
    ].filter(Boolean).join(' '));
  }

  function renderSuggestion({ target, text, skip }: DraftSuggestion, inline: boolean) {
    if (target.kind === 'guide') {
      return (
        <div key={target.findingId ?? target.label} className={styles.reviewSuggestion}>
          {inline ? <strong>Suggested fix</strong> : suggestions.length > 1 && <strong>{target.label}</strong>}
          <p>{text}</p>
          {target.open && <button type="button" className={editorStyles.secondary} onClick={target.open}>{target.actionLabel || 'Open in editor'}</button>}
          {target.href && <a href={target.href}>Open in editor</a>}
        </div>
      );
    }
    if (target.kind === 'search') {
      return (
        <div key={target.findingId ?? target.label} className={styles.reviewSuggestion}>
          <label className={styles.reviewSuggestion}>
            <span>Search description</span>
            <textarea className={styles.input} rows={3} maxLength={REVIEW_SEARCH_DESCRIPTION_MAX} value={text} onChange={(e) => {
              const value = e.target.value;
              setSuggestions((current) => current.map((item) => item.target === target ? { ...item, text: value } : item));
            }} />
          </label>
          <button type="button" className={editorStyles.primary}
            disabled={busy || savingSearch || !text.trim() || hasReviewPlaceholder(text)}
            onClick={async () => {
              setSavingSearch(true);
              setNotice('');
              try {
                await target.save(text.trim());
                setSuggestions((current) => current.filter((item) => item.target.kind !== 'search'));
                setNotice('Search description saved.');
              } catch (err) {
                setNotice(err instanceof Error ? err.message : 'Could not save the search description. Try again.');
              } finally {
                setSavingSearch(false);
              }
            }}>
            {savingSearch ? 'Saving…' : 'Save search description'}
          </button>
        </div>
      );
    }
    const label = inline
      ? target.kind === 'copy' ? target.subject : target.label.split(' · ').at(-1) || target.label
      : target.label;
    return (
      <div key={`${target.sectionId}:${target.path}`} className={styles.reviewSuggestion}>
        <label className={styles.reviewSuggestion}>
          <span>{label}</span>
          <textarea
            className={styles.input}
            rows={3}
            maxLength={target.kind === 'copy' ? target.max : 160}
            value={text}
            onChange={(e) => {
              const value = e.target.value;
              setSuggestions((current) => current.map((item) => item.target === target ? { ...item, text: value } : item));
            }}
          />
        </label>
        {target.kind === 'photo' && target.optional && (
          <label className={styles.reviewChoice}>
            <input type="checkbox" checked={!skip} onChange={(e) => {
              const checked = e.target.checked;
              setSuggestions((current) => current.map((item) => item.target === target ? { ...item, skip: !checked } : item));
            }} />
            Add this description if the photo conveys information
          </label>
        )}
      </div>
    );
  }

  function suggestionFor(findingId: string) {
    const matching = suggestions.filter(({ target }) => target.findingId === findingId);
    if (!matching.length) {
      return suggestions.some(({ target }) => target.kind === 'search' && target.relatedFindingId === findingId)
        ? <p className={styles.panelHelp}>The search description above can address this finding too.</p>
        : null;
    }
    return <div className={styles.reviewInline}>{matching.map((suggestion) => renderSuggestion(suggestion, true))}</div>;
  }

  const followUp = renderFollowUp?.((nextAnswers, answered) => void generate(nextAnswers, answered), busy);

  return (
    <>
      <div className={styles.reviewAction}>
        {!shown && targets.length > 0 && (
          <div className={styles.actions}>
            <button type="button" className={editorStyles.secondary} disabled={busy} onClick={() => void generate()}>
              <Sparkle size={15} aria-hidden="true" /> {busy ? 'Writing with AI…' : label}
            </button>
            {followUp}
          </div>
        )}
        {notice && <p className={styles.panelHelp} role="status">{notice}</p>}
        {shown && (
          <section className={renderFindings ? styles.reviewToolbar : styles.reviewSuggestions} aria-labelledby={headingId}>
            <h4 id={headingId} role="status">{guidance && suggestions.length === 1 ? 'AI suggestion' : 'Review AI suggestions'}</h4>
            {hasPlaceholders && <p className={styles.panelHelp}>Replace the words in double brackets to finish those fixes.</p>}
            {busy && <p className={styles.panelHelp} role="status">Drafting fixes from your answers…</p>}
            {!renderFindings && suggestions.map((suggestion) => renderSuggestion(suggestion, false))}
            <div className={styles.actions}>
              {onApply && suggestions.some(({ target }) => target.kind === 'copy' || target.kind === 'photo') && (
                <button type="button" className={editorStyles.primary} disabled={busy || savingSearch || !readyToApply.length} onClick={() => {
                  onApply(readyToApply);
                  setSuggestions((current) => current.filter((item) => !canApplyReviewSuggestion(item)));
                  setNotice('');
                }}>
                  Apply to draft
                </button>
              )}
              {followUp}
              <button type="button" className={editorStyles.secondary} disabled={busy || savingSearch} onClick={() => {
                setSuggestions([]);
                setNotice('');
              }}>
                {guidance ? 'Close suggestions' : 'Discard suggestions'}
              </button>
            </div>
          </section>
        )}
      </div>
      {renderFindings?.(suggestionFor)}
    </>
  );
}
