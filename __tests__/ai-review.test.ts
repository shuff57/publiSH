import { readFileSync } from 'node:fs';
import { d1, openMemoryDb } from './helpers/sqlite-d1';
import { updateSearchDescription } from '@/lib/builder/store';
import { afterEach, expect, it, vi } from 'vitest';
import { reviewRequest, suggestReview } from '@/lib/ai/review';
import { applyReviewSuggestions, copyReviewTargets, photoReviewTargets, reviewAnswerDetails, reviewQuestionKey } from '@/components/site-sections/review-fixes';
import { importedPageReview } from '@/components/site-sections/checks';
import type { PageDoc, Section } from '@/lib/builder/types';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('sends image bytes with their own ID and discards suggestions for unknown fields', async () => {
  vi.stubEnv('AI_API_KEY', 'fixture-key');
  const image = 'data:image/jpeg;base64,/9j/AAAA';
  const provider = vi.fn<typeof fetch>(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({
      suggestions: [{ id: '0', text: 'A red thread spool beside scissors.' }, { id: '2', text: 'Unexpected words.' }],
    }) } }],
  }));
  vi.stubGlobal('fetch', provider);
  const request = reviewRequest({ facts: '', items: [{ id: '0', kind: 'photo', image }] });
  expect(request).not.toBeNull();
  expect(await suggestReview(request!)).toEqual({
    suggestions: [{ id: '0', text: 'A red thread spool beside scissors.' }],
    needsInput: [],
  });
  const wire = JSON.parse(String(provider.mock.calls[0][1]?.body));
  expect(wire.zdr).toBe(true);
  expect(wire.model).toBe('claude-haiku-5.5');
  expect(wire.messages[1].content.slice(1)).toEqual([
    { type: 'text', text: '{"id":"0","kind":"photo"}' },
    { type: 'image_url', image_url: { url: image } },
  ]);
  expect(reviewRequest({ facts: '', items: [{ id: '0', kind: 'photo', image: 'https://example.com/a.jpg' }] })).toBeNull();
  expect(reviewRequest({ facts: '', items: [{ id: '0', kind: 'photo', image }, { id: '0', kind: 'photo', image }] })).toBeNull();
});

it('keeps questions separate from draft fixes and passes the owner’s new details back to AI', async () => {
  vi.stubEnv('AI_API_KEY', 'fixture-key');
  const question = 'How long do repairs usually take?';
  const draft = 'Most repairs take [[usual turnaround]].';
  const item = { id: '0', kind: 'copy', label: 'Questions · How long does it take?', sample: 'Write the answer here.', max: 200 };
  const noFacts = reviewRequest({ facts: '', items: [item] })!;
  const withFacts = reviewRequest({ facts: '', items: [{ ...item, details: 'Most repairs take a week.' }] })!;
  const answer = (result: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  const provider = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(answer({ suggestions: [], needsInput: [{ id: '0', text: question, draft }, { id: '2', text: 'Unknown item' }] }))
    .mockResolvedValueOnce(answer({ suggestions: [{ id: '0', text: 'Most repairs take about a week.' }], needsInput: [] }));
  vi.stubGlobal('fetch', provider);

  expect(await suggestReview(noFacts)).toEqual({ suggestions: [], needsInput: [{ id: '0', text: question, draft }] });
  expect(await suggestReview(withFacts)).toEqual({
    suggestions: [{ id: '0', text: 'Most repairs take about a week.' }], needsInput: [],
  });
  const wire = JSON.parse(String(provider.mock.calls[1][1]?.body));
  expect(wire.messages[1].content).toContain('"details":"Most repairs take a week."');
});

it('returns search description copy alongside other review suggestions', async () => {
  vi.stubEnv('AI_API_KEY', 'fixture-key');
  const description = 'Juniper Repair Studio repairs small household objects and makes replacement parts in Chico, CA.';
  const provider = vi.fn<typeof fetch>(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ suggestions: [{ id: '0', text: description }] }) } }],
  }));
  vi.stubGlobal('fetch', provider);
  const request = reviewRequest({
    facts: 'Juniper Repair Studio in Chico, CA.',
    items: [{ id: '0', kind: 'search', finding: 'Add a search description.', words: 'Repairs and replacement parts', current: '', terms: ['Chico'] }],
  });
  expect(request).not.toBeNull();
  expect(await suggestReview(request!)).toEqual({ suggestions: [{ id: '0', text: description }], needsInput: [] });
  expect(String(provider.mock.calls[0][1]?.body)).toContain('actual search description');
});

it('saves a reviewed description without replacing other settings or a newer description', async () => {
  const sql = openMemoryDb();
  for (const name of ['0049_site_pages.sql', '0050_site_pages_custom.sql']) sql.exec(readFileSync(`migrations/${name}`, 'utf8'));
  sql.exec("INSERT INTO site_pages (key, draft, description, title, slug) VALUES ('c-123456', 'kept', 'original', 'About', 'about')");
  const db = d1(sql);
  expect(await updateSearchDescription(db, 'c-123456', 'original', 'Updated words.', true)).toBe(true);
  expect(await updateSearchDescription(db, 'c-123456', 'original', 'Stale words.', true)).toBe(false);
  expect(await updateSearchDescription(db, 'c-654321', '', 'Missing page.', true)).toBe(false);
  expect(await updateSearchDescription(db, 'home', '', 'Home description.', false)).toBe(true);
  expect(sql.prepare("SELECT draft, description, title, slug FROM site_pages WHERE key = 'c-123456'").all())
    .toEqual([{ draft: 'kept', description: 'Updated words.', title: 'About', slug: 'about' }]);
});

it('routes a follow-up answer to its own question, including a short reply that needs context', () => {
  const faq: Section = {
    id: 'questions', type: 'faq', layout: {},
    content: { items: [
      { q: 'Can I collect my repair?', a: 'Write the answer here.' },
      { q: 'Can I pay online?', a: 'Write the answer here.' },
    ] },
  };
  const [pickup, payment] = copyReviewTargets(faq, faq);
  const answers = { [reviewQuestionKey(pickup)]: { question: 'Is studio pickup by appointment?', answer: ' Yes. ' } };
  expect(reviewAnswerDetails(pickup, answers)).toBe('Is studio pickup by appointment?\nYes.');
  expect(reviewAnswerDetails(pickup, {
    [reviewQuestionKey(pickup)]: { question: 'Which days can customers collect?', answer: 'Weekdays.', earlierDetails: reviewAnswerDetails(pickup, answers) },
  })).toBe('Which days can customers collect?\nWeekdays.\nIs studio pickup by appointment?\nYes.');
  expect(reviewAnswerDetails(payment, answers)).toBeUndefined();
  expect(reviewAnswerDetails({ ...pickup, subject: 'Can I pick up on Sundays?' }, answers)).toBeUndefined();
});

it('applies only matching draft fields, including an initially absent photo description', () => {
  const original: Section = {
    id: 'about', type: 'imageText', layout: {},
    content: { title: 'Meet us', body: 'Tell the story of how your business got started.', image: '/api/images/a.webp' },
  };
  const gallery: Section = {
    id: 'gallery', type: 'gallery', layout: {},
    content: { photos: [{ image: '/api/images/b.webp', alt: '' }, { image: '/api/images/c.webp', alt: 'Owner description' }] },
  };
  const doc: PageDoc = { version: 1, sections: [original, gallery] };
  const [copy] = copyReviewTargets(original, original);
  const [photo] = photoReviewTargets(original);
  const [galleryPhoto] = photoReviewTargets(gallery);
  const proposals = [
    { target: copy, text: 'We repair denim and workwear.' },
    { target: photo, text: 'Denim folded on a workbench.' },
    { target: galleryPhoto, text: 'Scissors and spools on a cutting mat.' },
  ] as const;
  const result = applyReviewSuggestions(doc, [...proposals]);
  expect(result.count).toBe(3);
  expect(importedPageReview(result.doc, doc)).toEqual([]);
  expect(result.doc.sections[1].content.photos).toMatchObject([{ alt: proposals[2].text }, { alt: 'Owner description' }]);
  expect(original.content.imageAlt).toBeUndefined();

  const edited: PageDoc = {
    ...doc,
    sections: [
      { ...original, content: { ...original.content, body: 'The owner typed this while AI was working.', image: '/api/images/new.webp' } },
      { ...gallery, content: { photos: [...(gallery.content.photos as { image: string; alt: string }[])].reverse() } },
    ],
  };
  expect(applyReviewSuggestions(edited, [...proposals])).toEqual({ doc: edited, count: 0 });
  expect(applyReviewSuggestions(doc, [...proposals], original.id).count).toBe(1);
  expect(applyReviewSuggestions(doc, [
    { target: copy, text: 'We repair [[what you repair]].' },
    { target: photo, text: 'Denim folded on a workbench.', skip: true },
  ])).toEqual({ doc, count: 0 });
});
