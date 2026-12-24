import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * Perplexity's thread, as the page renders it today.
 *
 * Checked against the live site: the composer is a Lexical editor (filled through the bridge in
 * `editor.ts`), a question is a user bubble, an answer is one `.prose` block, and a Stop button is
 * on screen while one generates. There is no per-turn wrapper worth trusting — the old one also
 * matched the composer's footer, so "the last turn" was a box that never holds an answer — so
 * questions and answers are read in document order.
 */
export const selectors = {
    promptInput: '#ask-input, textarea',
    // Tailwind's `group/user-bubble`; the slash has to be escaped for CSS, and the backslash for JS.
    userBubble: '.group\\/user-bubble',
    // The question itself; the bubble around it also carries the time it was sent.
    userText: '.whitespace-pre-line',
    assistantProse: '.prose',
    stopButton: 'button[aria-label^="Stop"]',
};

const count = (selector: string) => document.querySelectorAll(selector).length;

/** Every question and answer on the page, in the order they were asked. */
export function readConversation(): ChatMessage[] {
    const nodes = document.querySelectorAll<HTMLElement>(`${selectors.userBubble}, ${selectors.assistantProse}`);
    return Array.from(nodes).map((node) => {
        if (node.matches(selectors.userBubble)) {
            const textEl = node.querySelector<HTMLElement>(selectors.userText) ?? node;
            return { id: messageId('user'), role: 'user', text: textEl.innerText?.trim() || '', html: null };
        }
        return {
            id: messageId('assistant'),
            role: 'assistant',
            text: node.innerText?.trim() || '',
            html: node.innerHTML?.trim() || null,
        };
    });
}

const spec: ProviderSpec = {
    name: 'Perplexity',
    composer: selectors.promptInput,
    questions: () => count(selectors.userBubble),
    answers: () => count(selectors.assistantProse),
    generating: () => count(selectors.stopButton) > 0,
    lastAnswer: () => lastOf(document.querySelectorAll(selectors.assistantProse)),
    read: readConversation,
};

export const runPerplexityAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runPerplexityAgent = runPerplexityAgent;
