import type { Style } from './types';

export type Mode = 'practice' | 'review' | 'autopilot';
export type Pace = 'careful' | 'balanced' | 'fast' | 'custom';
export interface Reading {
  pace: Pace;
  /** Minutes between the start of one Facebook visit and the next (custom pace). */
  minGap: number;
  maxGap: number;
  /** Facebook visits a day; 0 = no limit. Only used by the custom pace. */
  limit: number;
  from: string;
  to: string;
  days: number[];
  jitterMin: number;
  breaks: boolean;
  breakEvery: [number, number];
  breakMin: [number, number];
  settleSec: [number, number];
  scrollSec: [number, number];
  screens: [number, number];
}

export type WebProviderId = 'chatgpt' | 'gemini' | 'claude' | 'deepseek' | 'qwen';
export type ApiProviderId = 'revoye' | 'anthropic' | 'gemini_api' | 'openai_compat';
export type ProviderId = WebProviderId | ApiProviderId;
export interface AiSettings {
  /** Main provider first, then the backups. */
  order: ProviderId[];
  api: Partial<Record<ApiProviderId, { key: string; model: string; baseUrl: string }>>;
  /** 0 = no limit. */
  callsPerDay: number;
  tokensPerDay: number;
}

export interface Settings {
  setupDone: boolean;
  setupStep: number;
  riskAccepted: boolean;
  paused: boolean;
  mode: Mode;
  /** Practice for the first day, then this mode by itself. */
  practiceUntil: number;
  resumeAfterRestart: boolean;
  accountPostsPerDay: number;
  country: string;
  newsLanguage: string;
  keepDays: number;
  reading: Reading;
  style: Style;
  ai: AiSettings;
  theme: 'system' | 'light' | 'dark';
  notify: boolean;
  keepAwake: boolean;
}

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
export const DEFAULT_STYLE: Style = {
  language: 'Bangla',
  voice: 'Clear, warm and direct, like a thoughtful friend who follows the news.',
  topics: [],
  blocked: [],
  emotions: ['pride', 'joy', 'hope', 'surprise', 'curiosity', 'nostalgia', 'concern', 'sadness', 'empathy', 'frustration', 'humour'],
  angles: ['question', 'critic', 'story', 'celebration', 'explainer', 'comparison', 'practical'],
  minWords: 40,
  maxWords: 90,
  emoji: 2,
  hashtags: 2,
  sensitive: { politics: 'neutral', religion: 'skip', crime: 'post', courts: 'neutral', ethnic: 'skip' },
};
export const DEFAULTS: Settings = {
  setupDone: false, setupStep: 0, riskAccepted: false, paused: false,
  mode: 'autopilot', practiceUntil: 0, resumeAfterRestart: true, accountPostsPerDay: 0,
  country: 'BD', newsLanguage: 'bn', keepDays: 14,
  reading: {
    pace: 'balanced', minGap: 1, maxGap: 2, limit: 0, from: '07:00', to: '23:30', days: ALL_DAYS, jitterMin: 30,
    breaks: true, breakEvery: [8, 15], breakMin: [5, 15], settleSec: [3, 8], scrollSec: [2, 7], screens: [2, 6],
  },
  style: DEFAULT_STYLE,
  ai: { order: [], api: {}, callsPerDay: 0, tokensPerDay: 0 },
  theme: 'system', notify: true, keepAwake: false,
};

export async function getSettings(): Promise<Settings> {
  const s = (await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined;
  return {
    ...DEFAULTS, ...s,
    reading: { ...DEFAULTS.reading, ...s?.reading },
    style: { ...DEFAULT_STYLE, ...s?.style, sensitive: { ...DEFAULT_STYLE.sensitive, ...s?.style?.sensitive } },
    ai: { ...DEFAULTS.ai, ...s?.ai },
  };
}

let queue: Promise<unknown> = Promise.resolve();
/** One write at a time, so two quick changes never undo each other. */
export function saveSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): Promise<Settings> {
  const next = queue.then(async () => {
    const now = await getSettings();
    const merged = { ...now, ...(typeof patch === 'function' ? patch(now) : patch) };
    await chrome.storage.local.set({ settings: merged });
    return merged;
  });
  queue = next.catch(() => undefined);
  return next;
}

/** What Autopost is really doing now: practice may still be running before the chosen mode. */
export const activeMode = (s: Pick<Settings, 'mode' | 'practiceUntil'>, now = Date.now()): Mode => (s.practiceUntil > now ? 'practice' : s.mode);

/** Changing state of the engine. Kept apart from the settings, which belong to the user. */
export interface State {
  /** The last run was practice; when that ends, the next times are planned again. */
  practising?: boolean;
  nextVisitAt: number;
  day: string;
  visitsToday: number;
  visitsUntilBreak: number;
  breakUntil: number;
  /** Facebook stop: 0 = none, Infinity is stored as -1 (waits for the user). */
  stopUntil: number;
  stopReason: string;
  strikes: number[];
  aiRest: Record<string, { until: number; reason: string }>;
  lastTickAt: number;
  account: { id: string; name: string } | null;
  notified: Record<string, number>;
}
export const FRESH_STATE: State = {
  nextVisitAt: 0, day: '', visitsToday: 0, visitsUntilBreak: 0, breakUntil: 0,
  stopUntil: 0, stopReason: '', strikes: [], aiRest: {}, lastTickAt: 0, account: null, notified: {},
};
export async function getState(now = new Date()): Promise<State> {
  const s = { ...FRESH_STATE, ...((await chrome.storage.local.get('state')).state as Partial<State> | undefined) };
  const day = now.toDateString();
  return s.day === day ? s : { ...s, day, visitsToday: 0 };
}
let stateQueue: Promise<unknown> = Promise.resolve();
export function saveState(patch: Partial<State> | ((s: State) => Partial<State>)): Promise<State> {
  const next = stateQueue.then(async () => {
    const now = await getState();
    const merged = { ...now, ...(typeof patch === 'function' ? patch(now) : patch) };
    await chrome.storage.local.set({ state: merged });
    return merged;
  });
  stateQueue = next.catch(() => undefined);
  return next;
}
