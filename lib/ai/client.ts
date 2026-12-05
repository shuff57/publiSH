// The AI model behind Ask AI: DeepSeek V4.1 Flash through an OpenAI-compatible provider (decided
// 2026-12-05: the "cheaper-inference" account). Settings come from the Worker:
//   AI_API_KEY   secret (wrangler secret put AI_API_KEY); without it Ask AI says it is not set up
//   AI_BASE_URL  default https://api.cheaperinference.com/v1
//   AI_MODEL     default deepseek-v4.1-flash
import { getCloudflareContext } from '@opennextjs/cloudflare';

export interface AiEnv {
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
}

export class AiError extends Error {}

export function aiEnv(): AiEnv {
  let cf: AiEnv = {};
  try {
    cf = getCloudflareContext().env as AiEnv;
  } catch {}
  // The Worker's own settings first; process.env for next dev and tests.
  return cf?.AI_API_KEY ? cf : { ...(process.env as AiEnv), ...Object.fromEntries(Object.entries(cf ?? {}).filter(([, v]) => v)) };
}

export const aiReady = (env: AiEnv = aiEnv()) => !!env.AI_API_KEY;

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

/** One answer from the model, which must be a JSON object. */
export async function askJson(messages: ChatMessage[], opts: { maxTokens?: number; env?: AiEnv; fetchImpl?: typeof fetch } = {}): Promise<Record<string, unknown>> {
  const env = opts.env ?? aiEnv();
  if (!env.AI_API_KEY) throw new AiError('Ask AI is not set up on this site yet.');
  const base = (env.AI_BASE_URL || 'https://api.cheaperinference.com/v1').replace(/\/$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
      body: JSON.stringify({
        model: env.AI_MODEL || 'deepseek-v4.1-flash',
        messages,
        temperature: 0.4,
        max_tokens: opts.maxTokens ?? 6000,
        response_format: { type: 'json_object' },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      console.error('[ai] provider answered', res.status, (await res.text().catch(() => '')).slice(0, 300));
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
