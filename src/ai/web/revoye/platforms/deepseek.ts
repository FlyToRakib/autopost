import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * DeepSeek's thread, as the live site renders it.
 *
 * Most class names are hashed and change between deploys; these are the few that are not. Turns
 * sit in a virtual list, so only the ones near the viewport are in the DOM — the newest answer
 * always is. Every turn is a `.ds-message`; an answer is the one holding the `.ds-markdown` block
 * that also carries `ds-assistant-message-main-content`, and a question is any other. The
 * composer's send button shows a stop icon while an answer streams, and the icon is the only thing
 * about that button that is not hashed.
 */
export const selectors = {
    promptInput: 'textarea',
    message: '.ds-message',
    userText: '.ds-collapsible-text',
    answer: '.ds-markdown.ds-assistant-message-main-content',
};

/** The question turns: every message that does not hold an answer. */
function questions(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>(selectors.message))
        .filter((el) => !el.querySelector(selectors.answer));
}

/** The first path segment of the stop icon; the send icon starts differently. */
const STOP_ICON_PATH_PREFIX = 'M2 4.88C2 3.68009 2 3.08013 2.30557 2.65954';

function isStopButtonVisible(): boolean {
    return Array.from(document.querySelectorAll('svg path'))
        .some((path) => path.getAttribute('d')?.startsWith(STOP_ICON_PATH_PREFIX) === true);
}

const count = (selector: string) => document.querySelectorAll(selector).length;

/** Every turn in the DOM, in order. */
export function readConversation(): ChatMessage[] {
    return Array.from(document.querySelectorAll<HTMLElement>(selectors.message)).map((turn) => {
        const answer = turn.querySelector<HTMLElement>(selectors.answer);
        if (!answer) {
            const text = turn.querySelector<HTMLElement>(selectors.userText) ?? turn;
            return { id: messageId('user'), role: 'user', text: text.innerText?.trim() || '', html: null };
        }
        return {
            id: messageId('assistant'),
            role: 'assistant',
            text: answer.innerText?.trim() || '',
            html: answer.innerHTML?.trim() || null,
        };
    });
}

const spec: ProviderSpec = {
    name: 'DeepSeek',
    composer: selectors.promptInput,
    // A signed-out browser is sent to chat.deepseek.com/sign_in — the same origin, so only the path says so.
    loginWall: () => location.pathname.startsWith('/sign_in'),
    questions: () => questions().length,
    answers: () => count(selectors.answer),
    generating: isStopButtonVisible,
    lastAnswer: () => lastOf(document.querySelectorAll(selectors.answer)),
    read: readConversation,
};

export const runDeepSeekAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runDeepSeekAgent = runDeepSeekAgent;
