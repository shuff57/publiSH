// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import OrdersList from '@/components/admin-ui/OrdersList';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('holds the selected orders during the request and retries the same IDs after a lost reply', async () => {
  const request = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(request.promise)
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { closed: [42], skipped: [] } })));
  vi.stubGlobal('fetch', fetch);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const button = (text: string) => [...container.querySelectorAll('button')].find((el) => el.textContent?.startsWith(text))!;
  try {
    act(() => root.render(<OrdersList bulkLimit={50} basePath="/admin/orders" selected="open" filters={[]}
      rows={[42, 43].map((id) => ({ href: `/admin/orders/${id}`, reference: `#${id}`, title: `Order ${id}`, badges: [], date: new Date(), dateLabel: 'today', total: '$1', selectable: true }))} />));
    const [first, other] = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    act(() => first.click());
    act(() => button('Mark delivered').click());
    expect(first.disabled).toBe(true);
    expect(other.disabled).toBe(true);
    expect(button('Select all').disabled).toBe(true);
    act(() => other.click());
    expect(other.checked).toBe(false);

    await act(async () => request.reject(new Error('Connection lost')));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not confirm');
    expect(first.checked).toBe(true);
    expect(other.disabled).toBe(false);

    await act(async () => button('Try again').click());
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ ids: [42] }, { ids: [42] }]);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('1 order marked delivered');
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

function renderOrders(total: number, pickups: number[] = []) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const rows = Array.from({ length: total }, (_, i) => ({
    href: `/admin/orders/${i + 1}`, reference: `#${i + 1}`, title: `Order ${i + 1}`, badges: [],
    date: new Date(), dateLabel: 'today', total: '$1', selectable: true, pickup: pickups.includes(i + 1),
  }));
  // An ineligible order must never consume a space in the batch.
  const pending = { ...rows[0], reference: '#999', href: '/admin/orders/999', selectable: false };
  act(() => root.render(<OrdersList bulkLimit={50} basePath="/admin/orders" selected="open" filters={[]} rows={[pending, ...rows]} />));
  const button = (s: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith(s))!;
  const boxes = () => [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  const click = (s: string) => act(() => button(s).click());
  const unmount = () => { act(() => root.unmount()); container.remove(); };
  return { container, button, boxes, click, unmount };
}

afterEach(() => vi.unstubAllGlobals());

it.each([49, 50, 51, 94])('offers a valid batch for %i eligible rows and submits only the reviewed IDs', async (total) => {
  const size = Math.min(50, total);
  const ids = Array.from({ length: size }, (_, i) => i + 1);
  const fetch = vi.fn().mockResolvedValue(Response.json({ success: true, data: { closed: ids, skipped: [] } }));
  vi.stubGlobal('fetch', fetch);
  const view = renderOrders(total);
  try {
    view.click(total > 50 ? `Select first 50 of ${total}` : `Select all ${total}`);
    expect(view.boxes().filter(b => b.checked)).toHaveLength(size);
    if (total > 50) {
      expect(view.container.textContent).toContain(`${total - 50} unselected`);
      expect(view.boxes()[50].disabled).toBe(true);
      expect(view.boxes()[0].disabled).toBe(false);
    }
    view.click(`Review ${size} selected`);
    expect(document.activeElement?.textContent).toContain('Show all results');
    expect(view.boxes()).toHaveLength(size);
    expect(view.container.textContent).not.toContain('#999');
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => view.button('Mark delivered').click());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ids });
    expect(view.container.textContent).toContain(`${size} orders marked delivered`);
    expect(view.boxes().some(b => b.checked)).toBe(false);
  } finally { view.unmount(); }
});

it('preserves a hand-picked order, permits a swap at the cap and clears the review', () => {
  const view = renderOrders(51);
  try {
    act(() => view.boxes()[50].click());
    view.click('Select 49 more');
    expect(view.boxes()[50].checked).toBe(true);
    expect(view.boxes()[49].disabled).toBe(true);
    act(() => view.boxes()[0].click());
    expect(view.boxes()[49].disabled).toBe(false);
    act(() => view.boxes()[49].click());
    view.click('Review 50');
    expect(view.container.querySelector('a[href="/admin/orders/1"]')).toBeNull();
    expect(view.container.querySelector('a[href="/admin/orders/51"]')).toBeTruthy();
    view.click('Show all results');
    view.click('Clear selection');
    expect(view.boxes().every(b => !b.disabled && !b.checked)).toBe(true);
  } finally { view.unmount(); }
});

it.each([
  { pickups: [1, 2, 3], label: 'Mark picked up', result: '2 orders marked as picked up.' },
  { pickups: [1, 3], label: 'Complete selected orders', result: '1 order marked as picked up. 1 order marked delivered.' },
])('counts only the orders actually closed for “$label”', async ({ pickups, label, result }) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ success: true, data: {
    closed: [1, 2], skipped: [{ id: 3, reason: 'Already picked up', alreadyComplete: true }],
  } })));
  const view = renderOrders(3, pickups);
  try {
    view.click('Select all');
    if (pickups.length === 2) expect(view.container.textContent).toContain('2 pickups · 1 delivery');
    await act(async () => view.button(label).click());
    expect(view.container.querySelector('[role=status]')?.textContent)
      .toBe(`${result} 1 order was already complete. No emails were sent.`);
    expect(view.container.querySelector('details li')?.textContent).toBe('#3: Already picked up');
  } finally { view.unmount(); }
});

it('shows an already completed batch in a short summary with collapsed details', async () => {
  const skipped = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1, reason: i < 25 ? 'Already picked up' : 'Already delivered', alreadyComplete: true,
  }));
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError('Connection lost'))
    .mockResolvedValueOnce(Response.json({ success: true, data: { closed: [], skipped } }));
  vi.stubGlobal('fetch', fetch);
  const view = renderOrders(50, Array.from({ length: 25 }, (_, i) => i + 1));
  try {
    view.click('Select all');
    await act(async () => view.button('Complete selected orders').click());
    expect(view.container.querySelector('[role=alert]')?.textContent).toMatch(/still eligible/);
    await act(async () => view.button('Try again').click());
    expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
    expect(view.container.querySelector('[role=status]')?.textContent)
      .toBe('All 50 orders were already complete. No emails were sent.');
    expect(view.container.querySelector('details')?.open).toBe(false);
    expect(view.container.querySelectorAll('details li')).toHaveLength(50);
  } finally { view.unmount(); }
});

it('separates already completed orders from those needing attention', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ success: true, data: {
    closed: [1], skipped: [
      { id: 2, reason: 'Already picked up', alreadyComplete: true },
      { id: 3, reason: 'Already refunded' },
      { id: 4, reason: 'Not found' },
    ],
  } })));
  const view = renderOrders(4, [2]);
  try {
    view.click('Select all');
    await act(async () => view.button('Complete selected orders').click());
    expect(view.container.querySelector('[role=status]')?.textContent)
      .toBe('1 order marked delivered. 1 order was already complete. 2 orders need attention. No emails were sent.');
    expect([...view.container.querySelectorAll('details li')].map(li => li.textContent))
      .toEqual(['#2: Already picked up', '#3: Already refunded', '#4: Not found']);
  } finally { view.unmount(); }
});
