import { AiError } from '../errors';

// Google Gemini API with the user's own Google AI Studio key: the native
// generateContent endpoint (same API and key header as sopost-web's Google
// provider). Runs in the service worker; the key stays in chrome.storage.local.

export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export const GEMINI_MODELS: readonly { id: string; label: string }[] = [
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (recommended)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (fastest)' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
];
export const GEMINI_DEFAULT_MODEL = GEMINI_MODELS[0]!.id;

const TIMEOUT_MS = 120_000;

function headers(apiKey: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Accept: 'application/json', 'x-goog-api-key': apiKey };
}

interface GoogleErrorBody {
  error?: { code?: number; message?: string; status?: string; details?: { reason?: string }[] };
}

async function errorFor(res: Response): Promise<AiError> {
  const body = (await res.json().catch(() => null)) as GoogleErrorBody | null;
  const detail = body?.error?.message ?? '';
  const msg = `${res.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`;
  // A wrong key comes back as 400 INVALID_ARGUMENT with reason API_KEY_INVALID.
  const badKey = body?.error?.details?.some((d) => d.reason === 'API_KEY_INVALID') || /api key not valid/i.test(detail);
  if (badKey || res.status === 401 || res.status === 403) return new AiError('AUTH', `Google rejected the API key (${msg})`, false);
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after')) || 30;
    return new AiError('RATE_LIMITED', `Gemini rate limit or quota reached (${msg})`, true, Date.now() + after * 1000);
  }
  if (res.status === 404) return new AiError('BAD_REQUEST', `This Gemini model is not available to your key (${msg})`, false);
  if (res.status >= 400 && res.status < 500) return new AiError('BAD_REQUEST', `Gemini refused the request (${msg})`, false);
  return new AiError('UNAVAILABLE', `Gemini server error (${msg})`, true, Date.now() + 60_000);
}

interface GenerateContentResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

const REFUSAL_REASONS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);

/** One stateless request: the whole Autopost prompt as a single user turn. */
export async function geminiGenerate(apiKey: string, model: string, prompt: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(`${GEMINI_API_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new AiError(timedOut ? 'TIMEOUT' : 'UNAVAILABLE', timedOut ? 'Gemini timed out' : 'Could not reach Gemini', true, Date.now() + 60_000);
  }
  if (!res.ok) throw await errorFor(res);
  const data = (await res.json().catch(() => null)) as GenerateContentResponse | null;
  if (data?.promptFeedback?.blockReason) throw new AiError('REFUSED', 'Gemini declined to write this post', false);
  const candidate = data?.candidates?.[0];
  if (candidate?.finishReason && REFUSAL_REASONS.has(candidate.finishReason)) throw new AiError('REFUSED', 'Gemini declined to write this post', false);
  // Thinking models can return thought parts first; only the answer parts are the reply.
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!text) throw new AiError('JOB_FAILED', 'Gemini returned an empty answer', true, Date.now() + 60_000);
  return text;
}

/** Text models the key can use, for the model picker (no embedding, image, audio or live models). */
export async function geminiModels(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  let res: Response;
  try {
    res = await fetchImpl(`${GEMINI_API_BASE_URL}/models?pageSize=200`, { headers: headers(apiKey), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new AiError('UNAVAILABLE', 'Could not reach Gemini', true);
  }
  if (!res.ok) throw await errorFor(res);
  const data = (await res.json().catch(() => null)) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] } | null;
  const ids = (data?.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => (m.name ?? '').replace(/^models\//, ''))
    .filter((id) => id.startsWith('gemini') && !/(embedding|image|tts|audio|live)/.test(id));
  return [...new Set(ids)].sort().reverse();
}
