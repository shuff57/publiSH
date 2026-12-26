// The AI model behind Ask AI: DeepSeek V4.1 Flash through an OpenAI-compatible provider (decided
// 2026-12-05: the "cheaper-inference" account). Settings come from the Worker:
//   AI_API_KEY   secret (wrangler secret put AI_API_KEY); without it Ask AI says it is not set up
//   AI_BASE_URL  default https://api.cheaperinference.com/v1
//   AI_MODEL     default deepseek-v4.1-flash
//   AI_VISION_MODEL  default claude-haiku-5.5 for photo descriptions
// Every request asks for zero data retention ("zdr": true, decided 2026-12-11): CheaperInference then
// routes it only to providers that keep neither prompts nor answers and don't train on them
// (https://www.cheaperinference.com/docs#zero-data-retention). Without it, request content may be kept.
// When no such provider is free it answers 503 zdr_capacity_unavailable; we say "busy" and never send
// the request again without the setting. The account-wide switch (dashboard → Data protection) is the
// second lock: with it on, a request can't drop the setting even by mistake.
import { getCloudflareContext } from '@opennextjs/cloudflare';

export interface AiEnv {
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_VISION_MODEL?: string;
}

export class AiError extends Error {}

const NOT_SET_UP = 'Ask AI is not set up on this site yet.';

export function aiEnv(): AiEnv {
  let cf: AiEnv = {};
  try {
    cf = getCloudflareContext().env as AiEnv;
  } catch {}
  // The Worker's own settings first; process.env for next dev and tests.
  return cf?.AI_API_KEY ? cf : { ...(process.env as AiEnv), ...Object.fromEntries(Object.entries(cf ?? {}).filter(([, v]) => v)) };
}

export const aiReady = (env: AiEnv = aiEnv()) => !!env.AI_API_KEY;

export type ChatPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user';
  content: string | ChatPart[];
}

/** One answer from the model, which must be a JSON object. */
export async function askJson(messages: ChatMessage[], opts: { model?: string; maxTokens?: number; env?: AiEnv; fetchImpl?: typeof fetch } = {}): Promise<Record<string, unknown>> {
  const env = opts.env ?? aiEnv();
  if (!env.AI_API_KEY) throw new AiError(NOT_SET_UP);
  const base = (env.AI_BASE_URL || 'https://api.cheaperinference.com/v1').replace(/\/$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
      body: JSON.stringify({
        model: opts.model || env.AI_MODEL || 'deepseek-v4.1-flash',
        messages,
        temperature: 0.4,
        max_tokens: opts.maxTokens ?? 6000,
        response_format: { type: 'json_object' },
        // No-keep, no-training routing only. Never dropped to get an answer (see the top of this file).
        zdr: true,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const code = errorCode(text);
      if (res.status === 503 && code === 'zdr_capacity_unavailable') {
        // No provider that keeps nothing is free right now. Not charged; never retried without zdr.
        console.error('[ai] no zero-data-retention route free right now');
        throw new AiError('Ask AI is busy, try again in a minute.');
      }
      console.error('[ai] provider answered', res.status, text.slice(0, 300));
      // invalid_zdr: the provider did not take the setting, so Ask AI can't run the way we promise.
      if (res.status === 400 && code === 'invalid_zdr') throw new AiError(NOT_SET_UP);
      throw new AiError(res.status === 429 ? 'The AI is busy right now. Try again in a minute.' : 'The AI could not answer. Try again.');
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content ?? '';
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new AiError('The AI answered in a way we could not use. Try again, or say it differently.');
    try {
      return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      throw new AiError('The AI answered in a way we could not use. Try again, or say it differently.');
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    if ((e as Error)?.name === 'AbortError') throw new AiError('The AI took too long. Try a smaller change.');
    console.error('[ai] request failed', e);
    throw new AiError('The AI could not answer. Try again.');
  } finally {
    clearTimeout(timer);
  }
}

/** The provider's error code (`{"error":{"code":...}}`, OpenAI's shape), or '' when there is none. */
function errorCode(text: string): string {
  try {
    const code = (JSON.parse(text) as { error?: { code?: unknown } })?.error?.code;
    return typeof code === 'string' ? code : '';
  } catch {
    return '';
  }
}
