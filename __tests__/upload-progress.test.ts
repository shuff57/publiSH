import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendForm } from '@/components/admin-ui/photo-request';
import { goodNext } from '@/components/builder/add-order';

/** A stand-in for the browser's own: `answer` is the server, null is no connection. */
function browser(answer: { status: number; text: string } | null, parts: number[] = []) {
  const made: { method: string; url: string; body: unknown }[] = [];
  class X {
    upload: { onprogress?: (e: unknown) => void } = {};
    status = 0; responseText = ''; onload = () => {}; onerror = () => {};
    private at = { method: '', url: '' };
    open(method: string, url: string) { this.at = { method, url }; }
    send(body: unknown) {
      made.push({ ...this.at, body });
      parts.forEach((loaded) => this.upload.onprogress!({ lengthComputable: true, loaded, total: 100 }));
      if (!answer) return this.onerror();
      this.status = answer.status; this.responseText = answer.text; this.onload();
    }
  }
  vi.stubGlobal('XMLHttpRequest', X);
  return made;
}
afterEach(() => vi.unstubAllGlobals());

describe('sending a photo', () => {
  it('says how much has gone, and answers as fetch does', async () => {
    const made = browser({ status: 200, text: '{"success":true}' }, [25, 100]);
    const form = new FormData(); const gone: number[] = [];
    const res = await sendForm('/api/admin/upload', form, (p) => gone.push(p));
    expect(gone).toEqual([0.25, 1]);
    expect(made).toEqual([{ method: 'POST', url: '/api/admin/upload', body: form }]);
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ success: true });
  });
  it('passes a refusal on, and fails the way fetch does without a connection', async () => {
    browser({ status: 413, text: 'too big' });
    expect((await sendForm('/x', new FormData(), () => {})).status).toBe(413);
    browser(null);
    await expect(sendForm('/x', new FormData(), () => {})).rejects.toBeInstanceOf(TypeError);
  });
});

describe('"Good to add next"', () => {
  const tiles = ['text', 'faq', 'hours', 'contact', 'gallery'].map((key) => ({ key, full: key === 'hours' }));
  it('offers two parts the page does not have, and none that cannot be added', () => {
    expect(goodNext(tiles, ['hero']).map((t) => t.key)).toEqual(['faq', 'contact']);
    expect(goodNext(tiles, ['faq', 'contact']).map((t) => t.key)).toEqual(['gallery']);
    expect(goodNext(tiles, ['faq', 'contact', 'gallery', 'hours'])).toEqual([]);
  });
});
