import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { runPrompt } from '@/ai/web/web-run';

/** Loaded only into the AI tab of the work window. */
export default defineUnlistedScript(() => {
  (globalThis as any).__autopostAi = { run: runPrompt };
});
