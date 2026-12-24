/**
 * Filling a Lexical composer, through Lexical.
 *
 * Perplexity's prompt box is a Lexical editor, and Lexical owns its DOM: it reverts any change it
 * did not make itself. Writing `textContent` — what `typeText` does for a `contenteditable` — is
 * undone on the next reconcile, so the box stayed empty, Enter sent nothing, and the run waited out
 * its whole budget for an answer to a question that was never asked. `execCommand` is no way round
 * it either: in a background tab Lexical does not trust the DOM selection, so `insertText` lands
 * but `delete` and line breaks are silently dropped, and residue from the last run piles up.
 *
 * What does work, focused or not, is the editor's own API: `setEditorState` replaces the content
 * outright. The editor instance hangs off the element as `__lexicalEditor`, which only the page's
 * own world can see — a content script's isolated world shares the DOM but not expando properties.
 * So the executor installs {@link installEditorBridge} in the MAIN world, and the adapter asks it
 * for the write with a DOM event, which both worlds do share.
 */

/** The event the adapter dispatches and the bridge answers. One name, passed to both sides. */
export const EDITOR_TEXT_EVENT = 'revoye:set-editor-text';

/**
 * Ask the page's editor to hold exactly `text`.
 *
 * Returns `true` only if an editor took it. `dispatchEvent` runs listeners synchronously and
 * reports `false` once one has called `preventDefault`, which is how the bridge says "done" across
 * the world boundary without anything else crossing it. `false` means no bridge or no Lexical
 * editor on this element — the caller falls back to typing.
 */
export function setEditorText(element: HTMLElement, text: string): boolean {
  return !element.dispatchEvent(
    new CustomEvent(EDITOR_TEXT_EVENT, { detail: text, bubbles: true, cancelable: true }),
  );
}

/**
 * Runs in the page's MAIN world, via `chrome.scripting.executeScript({ func, args })`.
 *
 * `func` is serialised to source, so this must not reference anything outside itself — the event
 * name comes in as an argument for that reason. Installed once per page; a second injection into a
 * page that outlived the first is a no-op.
 */
export function installEditorBridge(eventName: string): void {
  const w = window as unknown as Record<string, unknown>;
  if (w['__revoyeEditorBridge']) return;
  w['__revoyeEditorBridge'] = true;

  document.addEventListener(
    eventName,
    (event) => {
      const editor = (event.target as { __lexicalEditor?: any } | null)?.__lexicalEditor;
      const text = (event as CustomEvent).detail;
      if (!editor || typeof text !== 'string') return;

      try {
        // One paragraph, lines joined by line breaks: what Shift+Enter builds in the composer.
        const children: object[] = [];
        text.split('\n').forEach((line, i) => {
          if (i > 0) children.push({ type: 'linebreak', version: 1 });
          if (line) {
            children.push({ type: 'text', text: line, detail: 0, format: 0, mode: 'normal', style: '', version: 1 });
          }
        });

        // Built on the editor's own serialised state, so any root fields this Lexical version
        // expects are carried over rather than guessed at.
        const state = editor.getEditorState().toJSON();
        state.root.children = [
          { type: 'paragraph', children, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', version: 1 },
        ];
        editor.setEditorState(editor.parseEditorState(state));
        event.preventDefault();
      } catch {
        // Not handled: the adapter falls back to typing, and its own check reports a box that
        // still did not fill.
      }
    },
    true,
  );
}
