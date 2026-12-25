import { AiError } from '../errors';

// Any OpenAI-compatible Chat Completions API: OpenAI, OpenRouter, Groq,
// Together, DeepSeek API, Google Gemini's OpenAI endpoint, local Ollama /
// LM Studio. Configured with base URL + API key + model.

export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';

export interface OpenAiCompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const TIMEOUT_MS = 120_000;

export function normalizeBaseUrl(raw: string, hasKey = true): string {
  const u = new URL(raw.trim());
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (!hasKey || ['localhost', '127.0.0.1'].includes(u.hostname)))) {
    throw new AiError('BAD_REQUEST', 'Use an address that starts with https://. An http:// address is only allowed on this computer, or without a key.', false);
  }
  return u.toString().replace(/\/+$/, '');
}

/** Host permission pattern for the base URL's origin. */
export function originPattern(baseUrl: string): string {
  const u = new URL(baseUrl);
  return `${u.protocol}//${u.hostname}/*`;
}

function headers(cfg: Pick<OpenAiCompatConfig, 'apiKey'>): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`; // Local servers often need no key.
  return h;
}

async function errorFor(res: Response): Promise<AiError> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } | string } | null;
  const detail = typeof body?.error === 'string' ? body.error : (body?.error?.message ?? '');
  const msg = `${res.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`;
  if (res.status === 401 || res.status === 403) return new AiError('AUTH', `The API rejected the key (${msg})`, false);
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after')) || 30;
    return new AiError('RATE_LIMITED', `Rate limited (${msg})`, true, Date.now() + after * 1000);
  }
  if (res.status === 404) return new AiError('BAD_REQUEST', `Model or endpoint not found (${msg})`, false);
  if (res.status >= 400 && res.status < 500) return new AiError('BAD_REQUEST', `Request refused (${msg})`, false);
  return new AiError('UNAVAILABLE', `Server error (${msg})`, true, Date.now() + 60_000);
}

export async function openAiCompatGenerate(cfg: OpenAiCompatConfig, prompt: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: headers(cfg),
      body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: prompt }], stream: false }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new AiError(timedOut ? 'TIMEOUT' : 'UNAVAILABLE', timedOut ? 'The API timed out' : 'Could not reach the API', true, Date.now() + 60_000);
  }
  if (!res.ok) {
    const err = await errorFor(res);
    // Name the model and the fix: a 404 here nearly always means the saved model name is wrong.
    if (res.status === 404) err.message = `Model "${cfg.model}" or the endpoint was not found. In AI & style, use Load models and pick a model this API offers. (${err.message})`;
    throw err;
  }
  const data = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string | { type?: string; text?: string }[] | null; refusal?: string | null }; finish_reason?: string }[];
  } | null;
  const choice = data?.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw new AiError('REFUSED', 'The model declined to write this post', false);
  const content = choice?.message?.content;
  const text = (Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : (content ?? '')).trim();
  if (!text) throw new AiError('JOB_FAILED', 'The API returned an empty answer', true, Date.now() + 60_000);
  return text;
}

/**
 * Is `model` one the endpoint offers? Endpoints that list models reject any
 * other name with a 404 at reply time (e.g. "auto", which only Revoye
 * understands), so this is checked when the provider is saved. Returns null
 * when the model is fine (or the endpoint listed nothing), else a message
 * naming the models that are available.
 */
export function modelNotOfferedMessage(model: string, offered: string[]): string | null {
  if (!offered.length || offered.includes(model)) return null;
  const close = offered.filter((m) => m.toLowerCase().includes(model.toLowerCase()) || model.toLowerCase().includes(m.toLowerCase()));
  const shown = (close.length ? close : offered).slice(0, 5);
  const more = offered.length > shown.length ? ` and ${String(offered.length - shown.length)} more (Load models lists them all)` : '';
  return `This endpoint has no model "${model}". Use one of: ${shown.join(', ')}${more}.`;
}

export async function openAiCompatModels(cfg: Pick<OpenAiCompatConfig, 'baseUrl' | 'apiKey'>, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/models`, { headers: headers(cfg), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new AiError('UNAVAILABLE', 'Could not reach the API', true);
  }
  if (!res.ok) throw await errorFor(res);
  const data = (await res.json().catch(() => null)) as { data?: { id?: string }[]; models?: { name?: string }[] } | null;
  const ids = (data?.data ?? []).map((m) => m.id ?? '').concat((data?.models ?? []).map((m) => m.name ?? ''));
  return [...new Set(ids.filter(Boolean))].sort();
}
