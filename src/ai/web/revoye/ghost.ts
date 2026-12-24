/**
 * The Ghost Protocol
 * Filling a provider's composer, sending, and keeping the tab awake while it answers.
 */

import { setEditorText } from './editor';

/**
 * The longest this will spend animating keystrokes before it stops pretending.
 *
 * Typing is per character with a 10–30 ms pause, so the cost is linear in the prompt: a 5,000
 * character prompt is 100 seconds of typing before generation has even been asked for, and the
 * 32,000 the composer accepts is over ten minutes. Nothing bounded that — the run's `Deadline` is
 * only consulted once generation is under way — so a long prompt blew the whole budget in the one
 * phase that was supposed to be instant, and the agent stayed locked for the duration.
 *
 * Six seconds is a ceiling rather than a target. A prompt short enough to afford the unhurried rate
 * is still typed at it; a longer one has its pauses compressed towards `FLOOR_KEYSTROKE_MS` while
 * keeping every keystroke event; only a prompt too long for even that is put in whole.
 */
const MAX_TYPING_MS = 6_000;

/** The unhurried rate: what a prompt short enough to afford it is still typed at. */
const MIN_KEYSTROKE_MS = 10;
const MAX_KEYSTROKE_JITTER_MS = 20;

/**
 * The floor the per-keystroke pause is compressed to before the animation is abandoned.
 *
 * Chrome clamps a nested `setTimeout` to about 4 ms, so asking for less buys nothing at all — which
 * makes it the honest point at which to stop compressing and paste instead. Between the two rates a
 * long prompt is still typed character by character, with the full keydown/keypress/input/keyup
 * sequence each provider's composer is watching for; only the pauses shrink.
 */
const FLOOR_KEYSTROKE_MS = 4;

/**
 * Put `text` into whichever composer this provider has, in one go. **Replaces, never appends.**
 *
 * Checked against each of the six live composers, which come in three shapes:
 *
 * - a Lexical editor (Perplexity): only its own API takes a write, reached through the bridge in
 *   `editor.ts`. The bridge answers only for an element that carries a Lexical instance, so asking
 *   first costs nothing elsewhere.
 * - a React `<textarea>` (Qwen, DeepSeek): the value has to go through the prototype's setter, or
 *   React's value tracker treats it as already seen and the send button never enables.
 * - a ProseMirror or Quill `contenteditable` (ChatGPT, Claude, Gemini): both accept DOM written
 *   under them, but a bare text node loses every newline — "line one\nline two" arrived as one
 *   line. One `<p>` per line is the shape the editors build themselves for Shift+Enter, and they
 *   keep it.
 *
 * No animation and no timers. The agent tabs run in the background, where Chrome wakes a timer at
 * most once a second, and the per-character typing this replaces cost a second per character
 * there — the anti-occlusion injection reports the tab as visible, so the hidden-tab shortcut
 * never applied. That was the "prompt box is ready but nothing is typed" that every provider showed.
 */
export function fillComposer(element: HTMLElement, text: string): void {
  if (setEditorText(element, text)) return;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    pasteText(element, text);
    return;
  }
  if (element.isContentEditable) {
    setEditorParagraphs(element, text);
    return;
  }
  // Not a composer shape this knows; the keystroke path is the last thing left to try.
  void typeText(element, text);
}

/** What the composer holds now, whichever shape it is — for checking a fill landed. */
export function composerText(element: HTMLElement): string {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value;
  return element.textContent ?? '';
}

/**
 * Write `text` into a plain `<textarea>`/`<input>` composer.
 *
 * The value is written through the element prototype's own setter. React replaces `value` on the
 * element itself to track what it last saw, and a write through that replacement tells React the
 * new text is old news, so the `input` event that follows changes nothing and the send button never
 * enables. A content script's isolated world never sees React's replacement anyway; going through
 * the prototype makes the same call correct in the page's own world too.
 */
export function pasteText(element: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setValue) setValue.call(element, text);
  else element.value = text;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Write `text` into a ProseMirror/Quill composer as one paragraph per line. */
function setEditorParagraphs(element: HTMLElement, text: string): void {
  element.textContent = '';
  for (const line of text.split('\n')) {
    const p = document.createElement('p');
    if (line) p.textContent = line;
    else p.appendChild(document.createElement('br'));
    element.appendChild(p);
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Type `text` into a composer, keystroke by keystroke. The fallback for a composer of no known
 * shape; every known one is filled by `fillComposer` in one write.
 *
 * **Replaces, never appends.** Every one of these is a page Revoye reuses: the same tab runs the
 * next prompt, and a composer is not reliably empty when a run begins — a send that did not take,
 * a run that failed after typing, or text the person left there before the agent took the tab over.
 * Appending sends that residue to the provider joined onto the new prompt, which answers the wrong
 * question and, on the router path, hands whatever was in the box to whoever called the API.
 */
export async function typeText(element: HTMLElement, text: string) {
  clearComposer(element);

  // If the tab is hidden, Chrome severely clamps setTimeout (1000ms minimum).
  // Typing a 200-char prompt would take 3+ minutes, making the agent appear frozen.
  // To fix this, we bypass the typing animation and paste instantly in the background.
  //
  // The same shortcut is taken for a prompt too long to animate inside `MAX_TYPING_MS`, for the
  // same reason: the alternative is not a more human-looking send, it is a run that times out.
  const perChar = text.length > 0 ? MAX_TYPING_MS / text.length : MAX_TYPING_MS;
  if (document.visibilityState === 'hidden' || perChar < FLOOR_KEYSTROKE_MS) {
    setComposerText(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 100)); // Brief pause for React state
    return;
  }

  // `for…of` walks code points, not UTF-16 units. Indexing by `i` splits an emoji into two lone
  // surrogates and sends each as its own keystroke, which is how a prompt containing one arrives
  // mangled at the provider.
  let typed = '';
  for (const char of text) {
    // Randomized 10–30 ms between keystrokes, compressed towards the floor when the prompt is long
    // enough that the unhurried rate would not fit the budget.
    const jitter = Math.floor(Math.random() * MAX_KEYSTROKE_JITTER_MS) + MIN_KEYSTROKE_MS;
    const pause = Math.max(Math.min(jitter, perChar), FLOOR_KEYSTROKE_MS);
    await new Promise(resolve => setTimeout(resolve, pause));

    // Dispatch full keyboard event suite for each character
    element.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));

    typed += char;
    setComposerText(element, typed);

    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
  }
}

/** Empty the composer, whichever of the two shapes it is. */
function clearComposer(element: HTMLElement): void {
  setComposerText(element, '');
}

/**
 * Write the composer's whole value.
 *
 * A `contenteditable` is set through a text node rather than `textContent = …`, so a composer that
 * was showing a placeholder element keeps a single text child to grow rather than accumulating one
 * per keystroke.
 */
function setComposerText(element: HTMLElement, value: string): void {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    element.value = value;
    return;
  }
  if (element.isContentEditable) {
    element.textContent = value;
  }
}

/**
 * Send the prompt with the Return key, the way a person does.
 *
 * The full `keydown` → `keypress` → `keyup` sequence with `keyCode`/`which` filled in, because
 * these composers are React-controlled and several of them read the legacy fields that
 * `KeyboardEvent` only populates when they are passed explicitly.
 */
export function pressEnter(element: HTMLElement) {
  const init = {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  };
  element.dispatchEvent(new KeyboardEvent('keydown', init));
  element.dispatchEvent(new KeyboardEvent('keypress', init));
  element.dispatchEvent(new KeyboardEvent('keyup', init));
}

/**
 * Click `selector` if it is an enabled button, else press Return in `input`.
 *
 * The button is the more direct send where a provider has one; Return is what every composer also
 * honours, and is the path when the button is absent, disabled, or renamed.
 */
export function clickOrEnter(selector: string, input: HTMLElement): void {
  const button = document.querySelector<HTMLElement>(selector);
  const enabled = button
    && !(button as HTMLButtonElement).disabled
    && button.getAttribute('aria-disabled') !== 'true'
    && !button.classList.contains('disabled');
  if (enabled) button.click();
  else pressEnter(input);
}

export function keepTabAwake() {
  try {
    // Chrome's autoplay policy blocks AudioContext without prior user interaction.
    // If the tab was created in the background, this prevents the loud console error.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      console.log('Ghost Protocol: Skipping audio wake lock (no prior user gesture in this tab)');
      return () => { };
    }

    const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    gainNode.gain.value = 0;
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    oscillator.start();
    console.log('Ghost Protocol: Wake lock active (tab unthrottled)');

    return () => {
      try {
        oscillator.stop();
        audioCtx.close();
        console.log('Ghost Protocol: Wake lock released');
      } catch (e) { }
    };
  } catch (e) {
    console.error('Failed to create audio wake lock', e);
    return () => { };
  }
}
