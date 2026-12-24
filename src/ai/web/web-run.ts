// Runs in an AI-provider workspace tab (isolated world). Drives the site with
// Revoye's provider scripts, copied unchanged into ./revoye (see ./revoye/SOURCE.md),
// and turns their result into Autopost's DriverResult.

import type { AgentResult } from './revoye/agent';
import { runChatGPTAgent } from './revoye/platforms/chatgpt';
import { runClaudeAgent } from './revoye/platforms/claude';
import { runDeepSeekAgent } from './revoye/platforms/deepseek';
import { runGeminiAgent } from './revoye/platforms/gemini';
import { runPerplexityAgent } from './revoye/platforms/perplexity';
import { runQwenAgent } from './revoye/platforms/qwen';

export type WebProviderId = 'chatgpt' | 'claude' | 'gemini' | 'qwen' | 'deepseek' | 'perplexity';

export interface DriverResult {
  ok: boolean;
  text?: string;
  code?: 'NOT_LOGGED_IN' | 'UI_CHANGED' | 'TIMEOUT' | 'SEND_FAILED' | 'RATE_LIMITED' | 'REFUSED';
  error?: string;
}

const RUNNERS: Record<WebProviderId, (prompt: string, ms?: number) => Promise<AgentResult>> = {
  chatgpt: runChatGPTAgent,
  claude: runClaudeAgent,
  gemini: runGeminiAgent,
  qwen: runQwenAgent,
  deepseek: runDeepSeekAgent,
  perplexity: runPerplexityAgent,
};

/**
 * Error text → code, in the order Revoye's background/errors.ts classifies it.
 * "Did not send" stays SEND_FAILED (retryable); a missing element is UI_CHANGED.
 */
const PATTERNS: [RegExp, NonNullable<DriverResult['code']>][] = [
  [/did not send the prompt/i, 'SEND_FAILED'],
  [/waiting for selector|did not accept the prompt/i, 'UI_CHANGED'],
  [/\b(log|sign)(ged|ed)?[ -]?(in|out)\b|session expired|unauthori[sz]ed/i, 'NOT_LOGGED_IN'],
  [/rate.?limit|too many requests|usage limit|try again later/i, 'RATE_LIMITED'],
  [/content policy|violat|refused|not allowed|prohibited/i, 'REFUSED'],
  [/timed? ?out|timeout|never finished/i, 'TIMEOUT'],
];

export function classifyError(message: string): NonNullable<DriverResult['code']> {
  for (const [pattern, code] of PATTERNS) if (pattern.test(message)) return code;
  return 'UI_CHANGED';
}

/** The answer text, as Revoye's background/response.ts reads it: the last assistant turn, else the newest one in the log. */
export function answerText(res: AgentResult): string {
  const last = res.lastResponse?.text?.trim();
  if (last) return last;
  for (const turn of [...(res.chatLogs ?? [])].reverse()) {
    if (turn.role === 'assistant' && turn.text.trim()) return turn.text.trim();
  }
  return '';
}

export async function runPrompt(providerId: WebProviderId, prompt: string, timeoutMs: number): Promise<DriverResult> {
  const run = RUNNERS[providerId];
  let res: AgentResult;
  try {
    res = await run(prompt, timeoutMs);
  } catch (err) {
    res = { success: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (!res.success) {
    const error = res.error ?? 'The provider failed';
    return { ok: false, code: classifyError(error), error };
  }
  const text = answerText(res);
  if (!text) return { ok: false, code: 'UI_CHANGED', error: 'The answer was empty or could not be read' };
  return { ok: true, text };
}
