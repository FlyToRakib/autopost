import { clickOrEnter } from '../ghost';
import { lastOf } from '../dom';
import { messageId, runAgent, type ChatMessage, type ProviderSpec } from '../agent';

/**
 * ChatGPT's thread, as the live site renders it.
 *
 * Two layouts are live, and both are matched because ChatGPT rolls a redesign out account by
 * account:
 *
 * - **Classic.** The composer is `#prompt-textarea`, sent by `[data-testid="send-button"]`. Each
 *   turn is a `section[data-turn]`, and that is the unit to count: the `[data-message-id]` elements
 *   inside are not one per turn — an assistant turn carries an empty trailing one, so "the last
 *   assistant message" read as nothing. `.result-streaming` is the placeholder before the first token.
 * - **Redesign (seen October 2026).** None of the above exists. The composer is the ProseMirror
 *   inside `form[data-chatgpt-composer]`, with no id; the send button has no test id and is the
 *   form's only `type="submit"` button. Each message is a unit keyed `…:user` / `…:assistant` in
 *   `data-content-search-unit-key`, and the exchange that holds them says
 *   `data-talvt-turn-state="in_progress"` while the answer streams, `"complete"` once it is done.
 *   The answer itself is `[data-markdown-text-style="assistant-message"]`; the unit around it also
 *   carries a screen-reader "ChatGPT said:" heading, which is why the read goes to the markdown.
 *
 * In both, the composer swaps its send button for a Stop button while an answer streams. Its label
 * is localised and, in the redesign, it has no test id — so there the turn's `in_progress` state
 * counts as generating too, and a non-English page is still waited on properly.
 *
 * Timed live on the redesign (plain, web-search and reasoning answers): the answer text is final
 * about a second *before* Stop goes and the turn turns `complete`, neither signal ever blinked
 * mid-answer, and for up to two seconds afterwards the renderer keeps rewriting attributes
 * (`data-dil-message-id`, `data-search-result-target`, …) on the finished answer. Hence the quiet
 * wait watches the text alone, and the "stays finished" window is short.
 */
export const selectors = {
    promptInput: '#prompt-textarea, form[data-chatgpt-composer] .ProseMirror[contenteditable="true"]',
    sendButton: '[data-testid="send-button"], #composer-submit-button, form[data-chatgpt-composer] button[type="submit"]',
    stopButton: '[data-testid="stop-button"], button[aria-label^="Stop"]',
    userTurn: 'section[data-turn="user"], [data-content-search-unit-key$=":user"]',
    assistantTurn: 'section[data-turn="assistant"], [data-content-search-unit-key$=":assistant"]',
    message: '[data-message-author-role], [data-user-message-bubble]',
    streaming: '.result-streaming',
    turnInProgress: '[data-talvt-turn-state="in_progress"]',
    markdownContainer: '.markdown, [data-markdown-text-style="assistant-message"]',
};

/**
 * The turns matching `selector`, outermost only — so a page that ever carries both layouts' markers
 * on nested elements still counts, and reads, each turn once.
 *
 * One pass, not a pairwise comparison. This runs on every DOM change while an answer streams, and
 * comparing every turn against every other is quadratic in the length of the thread. It does not
 * need to be: `querySelectorAll` returns document order, and a subtree is contiguous in that order,
 * so a match nested in an earlier match always comes before the next match that is not — the last
 * outermost turn kept is the only one that can contain it.
 */
export function turns(selector: string): HTMLElement[] {
    const outermost: HTMLElement[] = [];
    let last: HTMLElement | null = null;
    for (const turn of document.querySelectorAll<HTMLElement>(selector)) {
        if (last?.contains(turn)) continue;
        outermost.push(turn);
        last = turn;
    }
    return outermost;
}

/** Every turn on the page, in order. */
export function readConversation(): ChatMessage[] {
    return turns(`${selectors.userTurn}, ${selectors.assistantTurn}`).map((turn) => {
        const message = turn.querySelector<HTMLElement>(selectors.message) ?? turn;
        if (turn.matches(selectors.userTurn)) {
            return { id: messageId('user'), role: 'user', text: message.innerText?.trim() || '', html: null };
        }
        // The first markdown block's parent holds every sibling block — code, lists, text.
        const markdown = message.querySelector<HTMLElement>(selectors.markdownContainer);
        const content = markdown?.parentElement ?? message;
        return {
            id: messageId('assistant'),
            role: 'assistant',
            text: content.innerText?.trim() || '',
            html: content.innerHTML?.trim() || null,
        };
    });
}

const spec: ProviderSpec = {
    name: 'ChatGPT',
    composer: selectors.promptInput,
    send: (composer) => clickOrEnter(selectors.sendButton, composer),
    questions: () => turns(selectors.userTurn).length,
    answers: () => turns(selectors.assistantTurn).length,
    generating: () => document.querySelector(`${selectors.stopButton}, ${selectors.turnInProgress}`) !== null,
    settled: () => !lastOf(turns(selectors.assistantTurn))?.querySelector(selectors.streaming),
    lastAnswer: () => lastOf(turns(selectors.assistantTurn)),
    quietIgnoresAttributes: true,
    stableMs: 300,
    read: readConversation,
};

export const runChatGPTAgent = (prompt: string, generationTimeoutMs?: number) => runAgent(spec, prompt, generationTimeoutMs);

// Attach to window for programmatic execution via chrome.scripting
(window as any).runChatGPTAgent = runChatGPTAgent;
