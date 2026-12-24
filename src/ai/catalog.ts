import type { ApiProviderId, ProviderId, WebProviderId } from '@/lib/settings';

export interface ProviderInfo { id: ProviderId; name: string; kind: 'web' | 'api'; origins: string[]; note: string; newChat?: string }
export const PROVIDERS: readonly ProviderInfo[] = [
  { id: 'chatgpt', name: 'ChatGPT', kind: 'web', origins: ['https://chatgpt.com/*'], newChat: 'https://chatgpt.com/?temporary-chat=true', note: 'Uses the account you are signed in to.' },
  { id: 'gemini', name: 'Gemini', kind: 'web', origins: ['https://gemini.google.com/*'], newChat: 'https://gemini.google.com/app', note: 'Uses the account you are signed in to.' },
  { id: 'claude', name: 'Claude', kind: 'web', origins: ['https://claude.ai/*'], newChat: 'https://claude.ai/new', note: 'Uses the account you are signed in to.' },
  { id: 'deepseek', name: 'DeepSeek', kind: 'web', origins: ['https://chat.deepseek.com/*'], newChat: 'https://chat.deepseek.com/', note: 'Uses the account you are signed in to.' },
  { id: 'qwen', name: 'Qwen', kind: 'web', origins: ['https://chat.qwen.ai/*'], newChat: 'https://chat.qwen.ai/', note: 'Uses the account you are signed in to.' },
  { id: 'revoye', name: 'Revoye', kind: 'api', origins: ['https://api.revoye.com/*'], note: 'One key, works in the background.' },
  { id: 'anthropic', name: 'Claude API', kind: 'api', origins: ['https://api.anthropic.com/*'], note: 'Your Anthropic key. Pay per use.' },
  { id: 'gemini_api', name: 'Gemini API', kind: 'api', origins: ['https://generativelanguage.googleapis.com/*'], note: 'Your Google AI Studio key.' },
  { id: 'openai_compat', name: 'OpenAI or compatible', kind: 'api', origins: [], note: 'OpenAI, OpenRouter, Groq, or a model on this computer.' },
];
export const provider = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)!;
export const isWeb = (id: ProviderId): id is WebProviderId => provider(id).kind === 'web';
export const API_DEFAULTS: Record<ApiProviderId, { model: string; baseUrl: string }> = {
  revoye: { model: 'revoye/auto', baseUrl: 'https://api.revoye.com' },
  anthropic: { model: 'claude-sonnet-5-6', baseUrl: 'https://api.anthropic.com' },
  gemini_api: { model: 'gemini-3.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  openai_compat: { model: '', baseUrl: 'https://api.openai.com/v1' },
};
