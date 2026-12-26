import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GetStarted from '@/components/admin-ui/GetStarted';
import { EMPTY_PROFILE, setupAnswers } from '@/lib/site-profile';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

describe('launch progress after the setup questions', () => {
  it('counts optional design preferences and notes consistently when resuming', () => {
    const profile = { ...EMPTY_PROFILE, colours: 'Green', inspiration: 'Leaves', notes: 'Call on Tuesdays' };
    expect(setupAnswers(profile)).toEqual([false, true, false, true]);
    const html = renderToStaticMarkup(
      <GetStarted siteName="Sample site" initial={profile} submittedAt={null} live={false} checklist={[]} />,
    );
    expect(html).toContain('Review and notify');
    expect(html).toContain('2 answered');
  });

  it.each([
    ['', false, false, '0 of 2 done'],
    ['Acorn Studio', false, false, '0 of 2 done · 1 started'],
    ['Acorn Studio', false, true, '1 of 2 done · 1 started'],
    ['Acorn Studio', true, false, '1 of 2 done'],
    ['Acorn Studio', true, true, 'All complete'],
  ] as const)('name %s, notified %s, photos complete %s shows %s', (name, notified, photos, expected) => {
    const html = renderToStaticMarkup(
      <GetStarted
        siteName="Sample site"
        initial={{ ...EMPTY_PROFILE, name }}
        submittedAt={notified ? '2026-12-01' : null}
        live={false}
        checklist={[
          { id: 'about', title: 'Business', done: notified, items: [] },
          { id: 'photos', title: 'Photos', done: photos, items: [] },
        ]}
      />,
    );
    expect(html).toContain(`<span>All launch steps</span> · See what’s left</span><small>${expected}</small>`);
    expect(html.includes('In progress · 1 of 4 sections answered')).toBe(Boolean(name) && !notified);
    expect(html.match(/<i data-state="done"/g) ?? []).toHaveLength(Number(notified) + Number(photos));
    expect(html.includes('<i data-state="started"')).toBe(Boolean(name) && !notified);
  });
});

it('shows checklist items completed within a launch task', () => {
  const html = renderToStaticMarkup(
    <GetStarted
      siteName="Sample site"
      initial={{ ...EMPTY_PROFILE, phoneChecked: true }}
      submittedAt={null}
      live={false}
      checklist={[
        { id: 'pages', title: 'Check your pages', done: false, items: [
          { label: 'Checked on phone', tick: 'phoneChecked', done: false },
          { label: 'Home page is published', done: false },
        ] },
      ]}
    />,
  );
  expect(html).toMatch(/role="progressbar"[^>]+aria-valuenow="1"[^>]+aria-valuetext="1 of 2 tasks done"/);
  expect(html).toContain('0 of 1 done');
});
