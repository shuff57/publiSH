// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ContactEmbed, { SampleFormContext } from '@/components/ContactEmbed';
import SiteProvider from '@/components/SiteProvider';
import { SITES } from '@/lib/sites';

vi.mock('next/script', () => ({ default: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const box = document.createElement('div');
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

function mount(key: 'showcase' | '4u3d' = 'showcase', sample = false) {
  document.body.appendChild(box);
  root = createRoot(box);
  const site = SITES[key];
  const props = { ...site, contactButton: site.contactButton ?? 'Send message', supportEmail: site.legal.supportEmail };
  act(() => root.render(
    <SiteProvider site={props}>
      <SampleFormContext.Provider value={sample}><ContactEmbed values={{ template: 'Ceramics' }} /></SampleFormContext.Provider>
    </SiteProvider>,
  ));
  return box.querySelector<HTMLDivElement>('[data-lhd-contact]');
}

// The service mounts after the page, holds references to the inputs and reuses the form for a second message.
async function embed(host: HTMLElement, picked = false, requiredBudget = false) {
  const form = document.createElement('form');
  form.className = 'lhd-cf';
  form.innerHTML = '<label>Name<input name="name" required></label><label>Email<input name="email" required></label>' +
    '<label>Kind<select name="kind" required></select></label>' +
    ['template', 'budget', 'timeline'].map(n => '<label>' + n + '<select name="' + n + '"><option value="">Optional</option><option>Ceramics</option></select></label>').join('') +
    '<label>Message<textarea name="message" required></textarea></label><button type="submit">Send</button>';
  const template = Array.from(form.querySelectorAll('select')).find(q => q.name === 'template')!;
  if (picked) template.value = 'Ceramics';
  if (requiredBudget) form.querySelector('select[name=budget]')!.setAttribute('required', '');
  host.appendChild(form);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { form, template };
}

describe('Start your site', () => {
  it('submits the sample form locally without making a request', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      mount('4u3d', true);
      act(() => box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      expect(box.querySelector('[role="status"]')?.textContent).toContain('nothing was sent');
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
  it('explains the reply and the visitor’s choice before the request is sent', () => {
    mount();
    const steps = Array.from(box.querySelectorAll('ol li'), li => li.textContent);
    expect(steps).toEqual([expect.stringMatching(/email.*questions/), expect.stringMatching(/quote/), expect.stringMatching(/you decide/i)]);
  });

  it('puts the four required answers first in actual tab order, with a single optional group before Send', async () => {
    const { form } = await embed(mount()!);
    expect(Array.from(form.querySelectorAll('[name]'), n => n.getAttribute('name'))).toEqual(['name', 'email', 'kind', 'message', 'template', 'budget', 'timeline']);
    const group = form.querySelector('details')!;
    expect(group.open).toBe(false);
    expect(group.querySelector('summary')?.textContent).toMatch(/optional/i);
    expect(group.querySelectorAll('select')).toHaveLength(3);
    expect(group.querySelector('[required],button')).toBeNull();
    expect(group.nextElementSibling?.textContent).toBe('Send');
  });

  it('keeps the original controls and a chosen template visible, including after Send another message', async () => {
    const host = mount()!;
    expect(JSON.parse(host.dataset.fields!)).toContainEqual(expect.objectContaining({ name: 'template', value: 'Ceramics' }));
    const { form, template } = await embed(host, true);
    expect(form.querySelector('details')?.open).toBe(true);
    form.replaceWith(document.createElement('p'));
    host.replaceChildren(form);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(form.querySelectorAll('details')).toHaveLength(1);
    expect(form.querySelector('details select')).toBe(template);
    expect(new FormData(form).get('template')).toBe('Ceramics');
    expect(form.textContent?.match(/For example/g)).toHaveLength(1);
  });

  it('keeps the example visible in the label without making it part of the message or taking over error descriptions', async () => {
    const host = mount()!;
    const rendering = embed(host);
    const textarea = host.querySelector('textarea')!;
    textarea.value = 'I would like a quote for a repair studio.';
    textarea.setAttribute('aria-describedby', 'contact-error');
    const { form } = await rendering;
    expect(textarea.previousElementSibling?.textContent).toContain('order online for pickup');
    expect(textarea.parentElement?.tagName).toBe('LABEL');
    expect(textarea.getAttribute('aria-describedby')).toBe('contact-error');
    expect(new FormData(form).get('message')).toBe('I would like a quote for a repair studio.');
    textarea.value = '';
    expect(new FormData(form).get('message')).toBe('');
  });

  it('leaves an unexpected embed intact rather than tucking a required field away', async () => {
    const { form } = await embed(mount()!, false, true);
    expect(form.querySelector('details')).toBeNull();
    expect(form.querySelectorAll('label')).toHaveLength(7);
    expect(form.textContent).not.toContain('For example');
  });

  it('leaves shop and sample forms alone', async () => {
    const { form } = await embed(mount('4u3d')!);
    expect(form.querySelector('details')).toBeNull();
    expect(form.textContent).not.toContain('For example');
    expect(box.querySelector('ol')).toBeNull();
    act(() => root.unmount());
    expect(mount('showcase', true)).toBeNull();
    expect(box.querySelector('ol')).toBeNull();
  });
});
