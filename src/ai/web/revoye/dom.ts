/**
 * DOM plumbing shared by every provider adapter.
 *
 * All six adapters carried byte-identical copies of `waitForElement` and of the completion poll.
 * One copy means a fix lands everywhere at once — which matters here, because the poll had a defect
 * every copy shared: the old loop rescheduled itself from inside a promise whose rejection had
 * already fired, so a generation that timed out left a 250 ms timer running for the lifetime of the
 * tab, re-scrolling the provider's page forever.
 */

/** How long to wait for an answer when the caller names no budget — chat mode's ceiling. */
export const DEFAULT_GENERATION_TIMEOUT_MS = 120_000;

/**
 * One budget for the whole scrape, so the phases share it rather than each starting a fresh clock.
 *
 * The executor's contract is that `timeoutMs` bounds the *run*. Generation and the stability wait
 * that follows it are two phases of one run, and giving each its own timeout is how a run that was
 * promised 180 s takes 210 s and is reported as a bridge timeout instead of a generation one.
 */
export class Deadline {
  private readonly at: number;

  constructor(totalMs: number) {
    this.at = Date.now() + totalMs;
  }

  /** Milliseconds left, never negative. */
  remaining(): number {
    return Math.max(0, this.at - Date.now());
  }

  expired(): boolean {
    return this.remaining() === 0;
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wait for a selector to appear, or throw once the timeout is up.
 *
 * A `MutationObserver` for latency and a timer for the ceiling — and both are torn down on every
 * exit, including the one where the element was already there. An observer left attached to
 * `document.body` with `subtree: true` on a chat page is a callback on every token that streams in.
 */
export function waitForElement(selector: string, timeoutMs = 10_000): Promise<HTMLElement> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLElement>(selector);
    if (existing) {
      resolve(existing);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    const observer = new MutationObserver(() => {
      const found = document.querySelector<HTMLElement>(selector);
      if (!found) return;
      finish();
      resolve(found);
    });

    const finish = (): void => {
      observer.disconnect();
      if (timer !== undefined) clearTimeout(timer);
    };

    // `document.body` is null only if the script runs before parsing reaches it, which
    // `chrome.scripting` does not do — but observing null throws, and a throw here would surface as
    // an unrelated failure.
    observer.observe(document.body ?? document.documentElement, {
      childList: true,
      subtree: true,
    });

    timer = setTimeout(() => {
      finish();
      reject(new Error(`Timeout waiting for selector: ${selector}`));
    }, timeoutMs);
  });
}

/**
 * Call `check` until it answers true, or the deadline passes.
 *
 * Re-checked on every DOM change rather than on a timer. The agent tabs spend most of a run in the
 * background, where Chrome wakes a timer once a second at most — so a 250 ms poll was a one-second
 * poll, and an answer that finished just after a check went unnoticed for the whole next tick. A
 * `MutationObserver` callback is not throttled: it runs as soon as the page changes, which is the
 * only moment the answer to `check` can change anyway. The timer is kept as a floor, for a check
 * whose answer depends on something other than the DOM.
 *
 * A plain loop rather than a self-rescheduling timer: when this function returns or throws, nothing
 * is left running. The deadline is tested *after* a check rather than by a racing timer, so a check
 * that was about to succeed is never cut off half way — and the overshoot is bounded by one check,
 * which the executor's five-second margin already covers.
 */
export async function pollUntil(
  check: () => boolean | Promise<boolean>,
  options: { deadline: Deadline; intervalMs?: number; message: string },
): Promise<void> {
  const interval = options.intervalMs ?? 250;

  for (;;) {
    if (await check()) return;
    if (options.deadline.expired()) throw new Error(options.message);
    await nextChange(interval);
  }
}

/** Resolves on the next change anywhere in the document, or after `maxMs`, whichever comes first. */
export function nextChange(maxMs: number): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => finish());
    const finish = (): void => {
      observer.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      resolve();
    };
    observer.observe(document.body ?? document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    timer = setTimeout(finish, maxMs);
  });
}

/**
 * Wait until `node` has gone `quietMs` without changing.
 *
 * The second completion signal, after the provider's own "I am done" control has gone: several of
 * them remove it a moment before the last block finishes rendering, and a scrape taken then is
 * truncated. Watching the answer itself for a short silence catches that late block; a page that
 * is already final costs exactly `quietMs`.
 *
 * Returns `true` when it settled and `false` when the budget ran out. **Not** a throw: by the time
 * this is called the provider has already reported that generation finished, so the text on the
 * page is the answer whether or not it has stopped twitching. Failing the whole run over a cursor
 * animation would turn a good scrape into a `GENERATION_TIMEOUT`.
 *
 * `contentOnly` watches the text and the element tree but not attributes, for a renderer that keeps
 * rewriting bookkeeping attributes on a finished answer — every one of those would restart the wait.
 */
export function waitForQuiet(node: Node | null, quietMs: number, deadline: Deadline, contentOnly = false): Promise<boolean> {
  if (!node) return Promise.resolve(true);
  return new Promise((resolve) => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const budget = setTimeout(() => finish(false), deadline.remaining());
    const observer = new MutationObserver(() => arm());
    const finish = (settled: boolean): void => {
      observer.disconnect();
      clearTimeout(budget);
      if (quietTimer !== undefined) clearTimeout(quietTimer);
      resolve(settled);
    };
    const arm = (): void => {
      if (quietTimer !== undefined) clearTimeout(quietTimer);
      quietTimer = setTimeout(() => finish(true), quietMs);
    };
    observer.observe(node, { childList: true, subtree: true, characterData: true, attributes: !contentOnly });
    arm();
  });
}

/** The last entry of a DOM collection, or null. Typed so an empty list cannot be indexed blindly. */
export function lastOf<T extends Element>(items: ArrayLike<T>): T | null {
  return items.length > 0 ? (items[items.length - 1] ?? null) : null;
}
