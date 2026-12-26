import { expect, it } from 'vitest';
import { recoveryKey, productRecovery } from '../lib/product-recovery';

const secret = 'x'.repeat(48);
function createStore() {
  const items = new Map<string, string>();
  const storage: Storage = {
    clear: () => items.clear(),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() { return items.size; },
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
  return { items, storage };
}

it('keeps unfinished fields for the same admin and shop without writing plain text', async () => {
  const { items, storage } = createStore();
  const key = await recoveryKey(secret, 'shop', '5', 'admin');
  const entry = await productRecovery(key!, storage);
  const text = JSON.stringify({ name: 'Green bowl', price: 'oops', note: '漢字' });
  await entry.write(text);
  expect([...items.values()].join('')).not.toContain('Green bowl');
  expect(await (await productRecovery(key!, storage)).read()).toEqual(text);
  for (const args of [['other', '5', 'admin'], ['shop', '5', 'another'], ['shop', '4', 'admin']]) {
    const other = await recoveryKey(secret, args[0], args[1], args[2]);
    expect(await (await productRecovery(other!, storage)).read()).toBeNull();
  }
  expect(await recoveryKey('', 'shop', '5', 'admin')).toBeNull();
  expect(await recoveryKey(secret, 'shop', '', 'admin')).toBeNull();
});

it('does not resurrect a discarded draft or overwrite a change from another tab', async () => {
  const { storage } = createStore();
  const key = await recoveryKey(secret, 'shop', '5', 'admin');
  const first = await productRecovery(key!, storage);
  const second = await productRecovery(key!, storage);
  await first.write('A');
  await expect(second.write('B')).rejects.toThrow(/another tab/);
  expect(await first.read()).toBe('A');
  await Promise.all([first.write('C'), first.write(null)]);
  expect(await first.read()).toBeNull();
});

it('isolates unsynced pages, authenticates their paths and leaves product recovery intact', async () => {
  const { items, storage } = createStore();
  const key = (await recoveryKey(secret, 'studio', '45', 'admin'))!;
  const page = await productRecovery(key, storage, '/home');
  const piece = await productRecovery(key, storage);
  await piece.write('bowl');
  await page.write('studio');
  expect(await (await productRecovery(key, storage, '/home')).read()).toBe('studio');
  expect(await (await productRecovery(key, storage, '/contact')).read()).toBeNull();
  const [slot, data] = [...items.entries()].find(([slot]) => slot.startsWith('publish.page.'))!;
  storage.setItem(slot.replace('home', 'contact'), data);
  await expect((await productRecovery(key, storage, '/contact')).read()).rejects.toThrow();
  await page.write(null);
  expect(await (await productRecovery(key, storage, '/home')).read()).toBeNull();
  expect(await piece.read()).toBe('bowl');
});
