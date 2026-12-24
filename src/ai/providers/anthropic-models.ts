// Kept apart from the SDK client so the dashboard does not load the SDK.
export const ANTHROPIC_MODELS = [
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (recommended)' },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (best writing)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest)' },
] as const;
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-6';
