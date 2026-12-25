import { db, log } from '@/lib/db';
import { getSettings, getState, saveState, type AiSettings, type ProviderId, type WebProviderId } from '@/lib/settings';
import { estimateTokens } from '@/lib/text';
import { inject, installHelpers, loadScript, openLane, run, tabUrl, withWindow } from '@/lib/window';
import { notify } from '@/lib/notify';
import type { z } from 'zod';
import { API_DEFAULTS, isWeb, provider } from './catalog';
import { AiError } from './errors';
import { parseJson } from './json';
import { anthropicGenerate } from './providers/anthropic';
import { geminiGenerate } from './providers/gemini-api';
import { normalizeBaseUrl, openAiCompatGenerate } from './providers/openai-compat';
import { jobResult, providerForModel, RevoyeClient, RevoyeError } from './providers/revoye';
import type { DriverResult } from './web/web-run';

export class NoAi extends Error {}
const DAY = 86_400_000;
const WEB_MS = 180_000;

function signedOut() {
  return !!document.querySelector('input[type="password"], a[href*="/login"], a[href*="ServiceLogin"], a[href*="/signin"], a[href*="/auth/"]') || [...document.querySelectorAll('button')].some((b) => /^(log ?in|sign ?in|continue with google)$/i.test(b.innerText.trim()));
}
async function viaWeb(id: WebProviderId, prompt: string): Promise<string> {
  const info = provider(id);
  if (!(await chrome.permissions.contains({ origins: info.origins }))) throw new AiError('NOT_ENABLED', `Autopost may not open ${info.name} yet. Turn it on again in AI & style.`, false);
  return withWindow(async () => {
    const started = Date.now();
    const tabId = await openLane(`ai:${id}`, info.newChat!);
    const origin = new URL(info.newChat!).origin;
    if (!(await tabUrl(tabId)).startsWith(`${origin}/`)) throw new AiError('NOT_LOGGED_IN', `Sign in to ${info.name} in this browser.`, false);
    await installHelpers(tabId, true);
    await loadScript(tabId, '/ai-driver.js', '__autopostAi');
    const r = await inject<DriverResult>({
      target: { tabId },
      func: (p: string, text: string, ms: number) => (globalThis as any).__autopostAi.run(p, text, ms) as Promise<unknown>,
      args: [id, prompt, Math.max(WEB_MS - (Date.now() - started) - 5000, 15_000)],
    }, WEB_MS + 30_000).catch((e: Error) => { if (/in time/.test(e.message)) throw new AiError('UNAVAILABLE', `${info.name} did not answer.`, true); throw e; });
    await chrome.alarms.create(`close:ai:${id}`, { delayInMinutes: 2 });
    if (r?.ok && r.text) return r.text;
    let code = r?.code ?? 'UI_CHANGED';
    // No question box, but a way to sign in: the account is signed out.
    if (code === 'UI_CHANGED' && (await run(tabId, signedOut).catch(() => false))) code = 'NOT_LOGGED_IN';
    const say: Partial<Record<string, string>> = {
      NOT_LOGGED_IN: `Sign in to ${info.name} in this browser.`,
      RATE_LIMITED: `${info.name} reached its limit.`,
      UI_CHANGED: `${info.name} changed its page, so Autopost cannot use it until an update.`,
      TIMEOUT: `${info.name} took too long to answer.`,
      SEND_FAILED: `${info.name} did not take the question.`,
      REFUSED: `${info.name} refused this topic.`,
    };
    throw new AiError(code, say[code] ?? `${info.name} did not answer.`, code === 'TIMEOUT' || code === 'SEND_FAILED', code === 'RATE_LIMITED' ? Date.now() + 15 * 60_000 : undefined);
  });
}

async function viaRevoye(key: string, model: string, prompt: string): Promise<string> {
  try {
    const client = new RevoyeClient(key);
    const job = await client.submit({ prompt, channel: 'auto', provider: providerForModel(model), timeout_ms: WEB_MS, deadline_ms: 600_000 }, crypto.randomUUID());
    return jobResult(await client.waitForJob(job.id, { deadlineAt: Date.now() + 600_000 }));
  } catch (e) {
    if (!(e instanceof RevoyeError)) throw new AiError('UNAVAILABLE', 'Could not reach Revoye.', true);
    if (['UNAUTHORIZED', 'FORBIDDEN', 'SUBSCRIPTION_INACTIVE', 'CHANNEL_NOT_ENTITLED'].includes(e.code)) throw new AiError('AUTH', 'Revoye did not accept the key or plan.', false);
    if (e.code === 'QUOTA_EXCEEDED') throw new AiError('QUOTA', 'The Revoye allowance is used up.', true, Date.parse(String(e.details?.resets_at)) || Date.now() + 3_600_000);
    if (e.code === 'RATE_LIMITED') throw new AiError('RATE_LIMITED', 'Revoye is busy.', true, Date.now() + (e.retryAfterSec ?? 30) * 1000);
    throw new AiError('UNAVAILABLE', 'Revoye is not available now.', true, Date.now() + 60_000);
  }
}

/** One question to one provider. */
export async function ask(id: ProviderId, ai: AiSettings, prompt: string): Promise<{ text: string; tokens: number; estimated: boolean }> {
  const guess = (text: string) => ({ text, tokens: estimateTokens(prompt) + estimateTokens(text), estimated: true });
  if (isWeb(id)) return guess(await viaWeb(id, prompt));
  const cfg = { ...API_DEFAULTS[id], key: '', ...ai.api[id] };
  if (!cfg.model || (!cfg.key && id !== 'openai_compat')) throw new AiError('NOT_CONFIGURED', `Add your key and model for ${provider(id).name}.`, false);
  if (id === 'anthropic') return { ...(await anthropicGenerate(cfg.key, cfg.model, prompt)), estimated: false };
  if (id === 'gemini_api') return guess(await geminiGenerate(cfg.key, cfg.model, prompt));
  if (id === 'revoye') return guess(await viaRevoye(cfg.key, cfg.model, prompt));
  return guess(await openAiCompatGenerate({ apiKey: cfg.key, baseUrl: normalizeBaseUrl(cfg.baseUrl, !!cfg.key), model: cfg.model }, prompt));
}

export async function usedToday(now = Date.now()) {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const calls = await db.aiCalls.where('at').between(start, start + DAY).toArray();
  return { calls: calls.length, tokens: calls.reduce((n, c) => n + c.tokens, 0) };
}

/** A refusal written as a normal answer. */
const REFUSAL = /^(?:i['’]?m (?:sorry|unable|not able)|(?:i am )?sorry\b|i (?:can['’]?t|cannot|won['’]?t) (?:help|assist|create|write|do|provide)|দুঃখিত)/i;

/** Rest times after a problem. The same problem never makes Autopost hammer a site. */
function restFor(e: AiError): number {
  if (e.retryAt) return e.retryAt;
  if (['NOT_LOGGED_IN', 'AUTH', 'NOT_CONFIGURED', 'NOT_ENABLED', 'BAD_REQUEST'].includes(e.code)) return Date.now() + 30 * 60_000;
  if (e.code === 'UI_CHANGED') return Date.now() + 60 * 60_000;
  return Date.now() + 2 * 60_000;
}

/**
 * Asks the main provider, then the backups, for an answer in one JSON shape.
 * A refusal is final: another AI is not used to get around it.
 */
export async function askJson<T>(task: string, prompt: string, schema: z.ZodType<T>, { small = false } = {}): Promise<{ data: T; provider: string }> {
  const { ai } = await getSettings();
  const used = await usedToday();
  // At 80% of a limit the user set, only deciding and writing go on.
  const room = small ? 0.8 : 1;
  if ((ai.callsPerDay && used.calls >= ai.callsPerDay * room) || (ai.tokensPerDay && used.tokens >= ai.tokensPerDay * room)) throw new NoAi('Your daily AI limit is reached. AI work continues tomorrow.');
  if (!ai.order.length) throw new NoAi('No AI is chosen yet.');
  const { aiRest } = await getState();
  let last = 'All your AI accounts are resting after a problem.';
  for (const id of ai.order) {
    if ((aiRest[id]?.until ?? 0) > Date.now()) { last = aiRest[id].reason; continue; }
    const name = provider(id).name;
    let text = prompt;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const started = Date.now();
      const note = (tokens: number, estimated: boolean, error: string) => db.aiCalls.add({ at: started, provider: name, task, tokens, estimated, ms: Date.now() - started, error });
      try {
        const r = await ask(id, ai, text);
        const data = parseJson(r.text, schema);
        if (!data && REFUSAL.test(r.text.trim())) throw new AiError('REFUSED', `${name} refused this topic.`, false);
        await note(r.tokens, r.estimated, data ? '' : 'The answer was not in the right form.');
        if (data) return { data, provider: name };
        last = `${name} gave an answer Autopost could not read.`;
        // Twice unreadable: a rest, so the same question is not asked again and again.
        if (attempt === 2) await saveState((s) => ({ aiRest: { ...s.aiRest, [id]: { until: Date.now() + 10 * 60_000, reason: last } } }));
        text = `${prompt}\n\nYour last answer was not valid JSON of the shape asked for. Return ONLY that JSON object.`;
      } catch (raw) {
        const e = raw instanceof AiError ? raw : new AiError('UNAVAILABLE', raw instanceof Error ? raw.message : String(raw), true);
        await note(0, true, e.message);
        if (e.code === 'REFUSED') throw e;
        last = e.message;
        if (attempt === 1 && ['TIMEOUT', 'SEND_FAILED'].includes(e.code)) continue;
        await saveState((s) => ({ aiRest: { ...s.aiRest, [id]: { until: restFor(e), reason: e.message } } }));
        await log('warn', `${e.message}${ai.order.length > 1 ? ' Trying the next AI.' : ''}`);
        if (['NOT_LOGGED_IN', 'AUTH', 'UI_CHANGED'].includes(e.code)) await notify(`ai:${id}`, 'Your AI needs attention', e.message);
        break;
      }
    }
  }
  throw new NoAi(last);
}
