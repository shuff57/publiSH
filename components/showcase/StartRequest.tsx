import type { ReactNode } from 'react';
import s from './StartRequest.module.css';

/**
 * The shared embed creates and submits its own form after the page loads. Move the original labels
 * together, so its validation, stored references and preselected answers still work. A different
 * embed structure should leave the original, fully visible form in place.
 */
export function groupStartQuestions(host: HTMLDivElement | null) {
  if (!host) return;
  const arrange = () => {
    const form = host.querySelector('form');
    if (!form || !form.classList.contains('lhd-cf')) return;
    observer.disconnect();
    const textarea = form.querySelector<HTMLTextAreaElement>(':scope > label > textarea[name="message"]');
    const message = textarea?.parentElement;
    if (!textarea || !message) return;
    const selects = Array.from(form.querySelectorAll('select'));
    const labels: HTMLElement[] = [];
    let picked = false;
    for (const name of ['template', 'budget', 'timeline']) {
      const q = selects.find(select => select.name === name);
      const label = q?.parentElement;
      if (!q || q.required || label?.tagName !== 'LABEL' || label.parentElement !== form) return;
      labels.push(label);
      if (q.value) picked = true;
    }
    // The embed owns the field value and uses aria-describedby for validation errors.
    const example = document.createElement('span');
    example.className = s.example;
    example.textContent = 'For example, “I make pottery and want customers to order online for pickup.”';
    message.insertBefore(example, textarea);
    const group = document.createElement('details');
    group.className = s.optional;
    const summary = document.createElement('summary');
    summary.textContent = 'Template, budget and timing (optional)';
    group.appendChild(summary);
    group.open = picked;
    for (const label of labels) group.appendChild(label);
    form.insertBefore(group, message.nextSibling);
  };
  const observer = new MutationObserver(arrange);
  observer.observe(host, { childList: true });
  arrange();
  return () => observer.disconnect();
}

export default function StartRequest({ children }: { children: ReactNode }) {
  return (
    <div className={s.request}>
      <div className={s.steps}>
        <strong>After you send your request</strong>
        <ol>
          <li>We read your message and email you with any questions.</li>
          <li>We send a quote for building your site.</li>
          <li>You decide whether to go ahead.</li>
        </ol>
      </div>
      {children}
    </div>
  );
}
