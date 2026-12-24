import { clickOrEnter } from '../ghost';
import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * Qwen's chat, as the live site renders it.
 *
 * The composer is a React `<textarea>`. `.send-button` exists only once the composer holds text —
 * an empty one shows a voice button in its place — and becomes `.stop-button` while an answer
 * generates. Each turn is a `.qwen-chat-message`; an answer's text is in `.phase-answer`, apart from
 * the thinking that precedes it.
 */
export const selectors = {
    promptInput: '.message-input-textarea',
    sendButton: '.send-button',
    stopButton: '.stop-button',
    messageWrapper: '.qwen-chat-message',
    userMessageClass: '.qwen-chat-message-user',
    assistantMessageClass: '.qwen-chat-message-assistant',
    answerPhase: '.phase-answer',
    markdownContainer: '.qwen-markdown',
    userTextContainer: '.user-message-content',
    // The header's "Log in / Sign up" pair. Qwen still chats as a guest — at `/c/guest`, with no
    // sidebar — but only for a message or two before a login prompt swallows the send.
    authButtons: '.auth-buttons',
    // The signed-in sidebar. It renders once the session has loaded, which is also when the app
    // starts honouring a send: on a fresh load the composer and its send button are on screen a
    // second before that, and a click in that second is dropped.
    sessionSidebar: '.sidebar-new-list-content',
};

const count = (selector: string) => document.querySelectorAll(selector).length;

/**
 * Rebuild Qwen's Monaco code blocks as plain `<pre><code>`.
 *
 * Monaco renders code as absolutely positioned `.view-line` divs and reorders them in the DOM as it
 * virtualises, so reading the block's text directly yields shuffled lines. Sorting by CSS `top` puts
 * them back in the order a reader sees.
 *
 * Mutates the clone it is handed, never the live page.
 */
function flattenCodeBlocks(clone: HTMLElement): void {
    clone.querySelectorAll('.qwen-markdown-code').forEach(block => {
        const sortedLines = Array.from(block.querySelectorAll<HTMLElement>('.view-line')).sort(
            (a, b) => (parseFloat(a.style.top) || 0) - (parseFloat(b.style.top) || 0),
        );

        const codeText = sortedLines
            .map(line => (line.textContent ?? '').replace(/ /g, ' '))
            .join('\n');

        const pre = document.createElement('pre');
        const code = document.createElement('code');
        // Presentation only. The chat page styles `.chatgpt-content pre/code` itself, but this
        // markup also has to survive the sanitiser, which keeps tags and drops attributes.
        code.textContent = codeText.trimEnd();
        pre.appendChild(code);

        block.parentNode?.replaceChild(pre, block);
    });
}

/**
 * `innerText` of a detached copy, as a reader would see it.
 *
 * `innerText` is layout-aware only for an element that is rendered; for a detached clone it is
 * `textContent`, and every list item and paragraph ran into the next — "…the Red Planet.Olympus
 * Mons…" — in the text handed back to the API. So the clone is mounted beside its original (where
 * the page's scoped CSS still applies), off-screen and transparent, read, and removed, all in one
 * synchronous step the page cannot render in between.
 */
function renderedText(clone: HTMLElement, beside: Element): string {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-100000px;top:0;width:800px;opacity:0;pointer-events:none';
    host.appendChild(clone);
    (beside.parentElement ?? document.body).appendChild(host);
    try {
        return clone.innerText?.trim() || '';
    } finally {
        host.remove();
    }
}

/** Every turn on the page, in order. */
export function readConversation(): ChatMessage[] {
    return Array.from(document.querySelectorAll<HTMLElement>(selectors.messageWrapper)).map((el) => {
        if (!el.classList.contains('qwen-chat-message-assistant')) {
            const textNode = el.querySelector<HTMLElement>(selectors.userTextContainer) ?? el;
            return { id: messageId('user'), role: 'user', text: textNode.innerText?.trim() || '', html: null };
        }

        // Skip the "Thinking" block and target the actual answer.
        const scope = el.querySelector(selectors.answerPhase) ?? el;
        const targetNode = scope.querySelector(selectors.markdownContainer) ?? scope;

        const clonedNode = targetNode.cloneNode(true) as HTMLElement;
        flattenCodeBlocks(clonedNode);

        return {
            id: messageId('assistant'),
            role: 'assistant',
            html: clonedNode.innerHTML?.trim() || null,
            text: renderedText(clonedNode, targetNode),
        };
    });
}

const spec: ProviderSpec = {
    name: 'Qwen',
    composer: selectors.promptInput,
    loginWall: () => count(selectors.authButtons) > 0 || location.pathname.startsWith('/c/guest'),
    // The send button is rendered only once the app has taken the input, and honoured only once the
    // session has loaded; until both, a send is lost. (A guest never gets the sidebar; the wait then
    // expires, the send is tried, and the login wall is what gets reported.)
    ready: () => count(selectors.sendButton) > 0 && count(selectors.sessionSidebar) > 0,
    send: (composer) => clickOrEnter(selectors.sendButton, composer),
    questions: () => count(selectors.userMessageClass),
    answers: () => count(selectors.assistantMessageClass),
    generating: () => count(selectors.stopButton) > 0,
    // The composer shows its send button again (disabled, the box being empty) only once the answer
    // has finished; while one generates that slot holds the Stop button, and nothing in between.
    settled: () => count(selectors.sendButton) > 0,
    lastAnswer: () => lastOf(document.querySelectorAll(selectors.assistantMessageClass)),
    // Qwen renders an answer in whole blocks with pauses between them, and once showed the composer
    // as finished while a stalled block was still to come. A longer silence is the cheap insurance;
    // a stall longer than this is Qwen's stream, not its page, and no page signal shows it.
    quietMs: 1_500,
    read: readConversation,
};

export const runQwenAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runQwenAgent = runQwenAgent;
