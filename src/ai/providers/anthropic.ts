import Anthropic from '@anthropic-ai/sdk';
import { AiError } from '../errors';

// Anthropic Claude API with the user's own key, through the official SDK.
// Runs in the extension service worker (never in a web page), so the SDK's
// browser guard is lifted explicitly; the key stays in chrome.storage.local.

export { ANTHROPIC_DEFAULT_MODEL, ANTHROPIC_MODELS } from './anthropic-models';

export function anthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, timeout: 120_000, maxRetries: 2 });
}

export function mapAnthropicError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AiError('AUTH', 'Anthropic rejected the API key or its permissions', false);
  }
  if (err instanceof Anthropic.RateLimitError) {
    const after = Number(err.headers?.get('retry-after')) || 30;
    return new AiError('RATE_LIMITED', 'Anthropic rate limit', true, Date.now() + after * 1000);
  }
  if (err instanceof Anthropic.NotFoundError) return new AiError('BAD_REQUEST', 'This Claude model is not available to your API key', false);
  if (err instanceof Anthropic.BadRequestError) return new AiError('BAD_REQUEST', `Anthropic refused the request: ${err.message}`, false);
  if (err instanceof Anthropic.APIConnectionError) return new AiError('UNAVAILABLE', 'Could not reach Anthropic', true, Date.now() + 60_000);
  if (err instanceof Anthropic.APIError) return new AiError('UNAVAILABLE', `Anthropic error ${err.status ?? ''}`.trim(), true, Date.now() + 60_000);
  return new AiError('UNAVAILABLE', err instanceof Error ? err.message : String(err), true);
}

/** One stateless request: the whole Autopost prompt as a single user message. */
export async function anthropicGenerate(apiKey: string, model: string, prompt: string): Promise<{ text: string; tokens: number }> {
  const client = anthropicClient(apiKey);
  try {
    const response = await client.messages.create({ model, max_tokens: 16000, messages: [{ role: 'user', content: prompt }] });
    if (response.stop_reason === 'refusal') throw new AiError('REFUSED', 'Claude declined to write this post', false);
    const text = response.content
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join('')
      .trim();
    if (!text) throw new AiError('JOB_FAILED', 'Claude returned an empty answer', true, Date.now() + 60_000);
    return { text, tokens: response.usage.input_tokens + response.usage.output_tokens };
  } catch (err) {
    throw mapAnthropicError(err);
  }
}

/** Model ids the key can use (newest first), for the model picker. */
export async function anthropicModels(apiKey: string): Promise<string[]> {
  try {
    const ids: string[] = [];
    for await (const m of anthropicClient(apiKey).models.list({ limit: 50 })) ids.push(m.id);
    return ids;
  } catch (err) {
    throw mapAnthropicError(err);
  }
}
