// lib/email/transport.ts sendEmail: a failure says whether the message was handed to the provider (attempted), so a
// caller that limits sends (the collab board's replies, lib/collab-relay.ts) never frees a place for an email that may
// have gone out anyway, as a timeout after the provider took it would.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let send: (m: unknown) => Promise<unknown>;
const logged: unknown[][] = [];

vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { EMAIL: { send: (m: unknown) => send(m) } } }) }));
vi.mock('@/lib/db', () => ({
  getD1: () => ({
    prepare: () => ({
      bind: (...args: unknown[]) => ({
        run: async () => {
          logged.push(args);
          return { meta: { changes: 1 } };
        },
      }),
    }),
  }),
}));

const { sendEmail } = await import('@/lib/email/transport');
const MAIL = { to: 'poster@example.com', subject: 'Hi', text: 'Hi', html: '<p>Hi</p>', kind: 'collab_reply' as const, replyTo: 'replier@example.com' };

describe('sendEmail', () => {
  beforeEach(() => {
    logged.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('a send the provider rejects or times out on reports attempted, since it may have gone out', async () => {
    send = async () => {
      throw new Error('timeout');
    };
    const r = await sendEmail(MAIL);
    expect(r).toMatchObject({ success: false, attempted: true });
    expect(logged).toHaveLength(1);
  });

  it('a send that went through is a success', async () => {
    send = async () => ({ messageId: 'm1' });
    expect(await sendEmail(MAIL)).toEqual({ success: true, error: null, messageId: 'm1' });
  });
});
