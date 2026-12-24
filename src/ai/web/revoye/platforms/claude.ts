import { clickOrEnter } from '../ghost';
import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * Claude's thread, as the live site renders it.
 *
 * A question is `[data-testid="user-message"]`; the `data-user-message-bubble` attribute the old
 * selector relied on is gone, which is how every user turn dropped out of the log. An answer sits
 * in a container that says outright whether it is still coming — `data-is-streaming="true"` and
 * then `"false"` — which is a better completion signal than the Stop button, and used with it.
 */
export const selectors = {
    promptInput: '[data-testid="chat-input"]',
    sendButton: 'button[aria-label="Send message"]',
    stopButton: '[aria-label="Stop response"]',
    userMessage: '[data-testid="user-message"]',
    answer: '[data-is-streaming]',
    answerStreaming: '[data-is-streaming="true"]',
    answerContent: '.font-claude-response',
    markdownContainer: '.standard-markdown',
};

const count = (selector: string) => document.querySelectorAll(selector).length;

/** Every turn on the page, in order. */
export function readConversation(): ChatMessage[] {
    return Array.from(document.querySelectorAll<HTMLElement>(`${selectors.userMessage}, ${selectors.answer}`)).map((el) => {
        if (el.matches(selectors.userMessage)) {
            return { id: messageId('user'), role: 'user', text: el.innerText?.trim() || '', html: null };
        }
        const content = el.querySelector<HTMLElement>(selectors.markdownContainer)
            ?? el.querySelector<HTMLElement>(selectors.answerContent)
            ?? el;
        return {
            id: messageId('assistant'),
            role: 'assistant',
            text: content.innerText?.trim() || '',
            html: content.innerHTML?.trim() || null,
        };
    });
}

const spec: ProviderSpec = {
    name: 'Claude',
    composer: selectors.promptInput,
    // A signed-out browser is sent to claude.ai/login — the same origin, so only the path says so.
    loginWall: () => location.pathname.startsWith('/login'),
    send: (composer) => clickOrEnter(selectors.sendButton, composer),
    questions: () => count(selectors.userMessage),
    answers: () => count(selectors.answer),
    generating: () => count(selectors.stopButton) > 0 || count(selectors.answerStreaming) > 0,
    settled: () => lastOf(document.querySelectorAll(selectors.answer))?.getAttribute('data-is-streaming') === 'false',
    lastAnswer: () => lastOf(document.querySelectorAll(selectors.answer)),
    read: readConversation,
};

export const runClaudeAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runClaudeAgent = runClaudeAgent;
