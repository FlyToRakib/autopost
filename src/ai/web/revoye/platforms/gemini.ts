import { clickOrEnter } from '../ghost';
import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * Gemini's thread, as the live site renders it.
 *
 * Turns are the `user-query` and `model-response` elements. While an answer streams the send
 * button carries a `stop` class and parts of the page are `aria-busy`; the response's blocks are
 * marked `pending` until final, and its footer gains `complete`. The old adapter looked for a Stop
 * button by label and a spinner by class, neither of which exists any more, so it declared the
 * answer done the moment a `model-response` appeared — a second and a half before it was.
 */
export const selectors = {
    promptInput: 'rich-textarea .ql-editor',
    sendButton: '.send-button',
    // What the send button becomes once Angular has taken the input; a click before that is dropped.
    sendReady: '.send-button.has-input, .send-button.submit',
    stopButton: '.send-button.stop, button[aria-label^="Stop"]',
    busy: '[aria-busy="true"]',
    userQuery: 'user-query',
    userTextLine: '.query-text-line',
    userText: '.query-text',
    modelResponse: 'model-response',
    pending: '.pending',
    markdownContainer: '.markdown',
};

const count = (selector: string) => document.querySelectorAll(selector).length;

/** The question as typed: its lines, without the screen-reader "You said" the bubble also holds. */
function questionText(turn: HTMLElement): string {
    const lines = Array.from(turn.querySelectorAll<HTMLElement>(selectors.userTextLine));
    if (lines.length > 0) return lines.map((line) => line.innerText?.trim() ?? '').join('\n').trim();
    const text = (turn.querySelector<HTMLElement>(selectors.userText) ?? turn).innerText?.trim() || '';
    return text.replace(/^You said\s*/, '');
}

/** Every turn on the page, in order. */
export function readConversation(): ChatMessage[] {
    return Array.from(document.querySelectorAll<HTMLElement>(`${selectors.userQuery}, ${selectors.modelResponse}`)).map((turn) => {
        if (turn.matches(selectors.userQuery)) {
            return { id: messageId('user'), role: 'user', text: questionText(turn), html: null };
        }
        const content = turn.querySelector<HTMLElement>(selectors.markdownContainer) ?? turn;
        return {
            id: messageId('assistant'),
            role: 'assistant',
            text: content.innerText?.trim() || '',
            html: content.innerHTML?.trim() || null,
        };
    });
}

const spec: ProviderSpec = {
    name: 'Gemini',
    composer: selectors.promptInput,
    ready: () => count(selectors.sendReady) > 0,
    send: (composer) => clickOrEnter(selectors.sendButton, composer),
    questions: () => count(selectors.userQuery),
    answers: () => count(selectors.modelResponse),
    generating: () => count(selectors.stopButton) > 0 || count(selectors.busy) > 0,
    settled: () => !lastOf(document.querySelectorAll(selectors.modelResponse))?.querySelector(selectors.pending),
    lastAnswer: () => lastOf(document.querySelectorAll(selectors.modelResponse)),
    read: readConversation,
};

export const runGeminiAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runGeminiAgent = runGeminiAgent;
