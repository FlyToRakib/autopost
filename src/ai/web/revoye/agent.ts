/**
 * One run of one provider: fill, send, wait, read.
 *
 * The lifecycle is the same on every provider — the six adapters used to carry six copies of it,
 * and a fix to the copy that ran Qwen was not a fix to the copy that ran Claude. What differs
 * between providers is only how each stage shows on the page: which element is the composer, what
 * says the prompt was sent, what says the answer is still coming, and where the answer is. Each
 * adapter says those in a {@link ProviderSpec}, checked against the live site; this does the rest.
 *
 * Every wait here is driven by DOM changes rather than timers (see `dom.ts`): the agent tabs run in
 * the background, where a timer wakes at most once a second.
 */

import { fillComposer, composerText, keepTabAwake, pressEnter } from './ghost';
import { DEFAULT_GENERATION_TIMEOUT_MS, Deadline, nextChange, pollUntil, waitForQuiet } from './dom';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  html: string | null;
}

export interface ProviderSpec {
  /** Shown in errors and logs. */
  name: string;
  /** The composer. Waited for, so a page still loading is a pause rather than a failure. */
  composer: string;
  /**
   * Is the page showing that nobody is signed in — a login route, a guest chat, a "Log in" header.
   * A provider that stays on its own origin for this gets past the executor's origin check; without
   * it the run ends in a send timeout or a missing composer, and the router retries something no
   * retry can fix. Checked when the composer never appears and when a send keeps failing — not up
   * front, since a page can show a guest header for a moment while its session loads — and
   * reported so it is classified as `NOT_LOGGED_IN`.
   */
  loginWall?: () => boolean;
  /**
   * Is the page ready to be sent to, once the composer holds the prompt — for a provider whose
   * send button only arms after its own framework has processed the input. Waited for briefly;
   * the send goes ahead regardless, so a renamed class costs a moment rather than the run.
   */
  ready?: () => boolean;
  /** Sends the prompt. Defaults to Return in the composer. */
  send?: (composer: HTMLElement) => void;
  /** How many questions are on the page. Growth is the proof a send took. */
  questions: () => number;
  /** How many answers are on the page. Growth is the proof generation started. */
  answers: () => number;
  /** Is the provider's own "generating" control showing — a Stop button, a busy flag. */
  generating: () => boolean;
  /** Is the newest answer marked final, for a provider that says so. Defaults to yes. */
  settled?: () => boolean;
  /** The newest answer's element, watched for a final silence before it is read. */
  lastAnswer: () => Element | null;
  /** How long that silence has to last. Defaults to `QUIET_MS`; longer for a provider that renders in bursts. */
  quietMs?: number;
  /**
   * Judge that silence by the answer's text and elements only, not its attributes — for a provider
   * whose renderer keeps rewriting attributes on an answer that is already final.
   */
  quietIgnoresAttributes?: boolean;
  /**
   * How long the page has to keep looking finished before the answer is read. Defaults to
   * `DONE_STABLE_MS`, which is sized for a busy control that blinks between phases; shorter only for
   * a provider whose "done" is two independent signals that were never seen to blink.
   */
  stableMs?: number;
  /** Every turn on the page, in order. */
  read: () => ChatMessage[];
}

export interface AgentResult {
  success: boolean;
  lastResponse?: ChatMessage | null;
  chatLogs?: ChatMessage[];
  error?: string;
}

/** How long the composer has to appear. The same ceiling `waitForElement` used. */
const COMPOSER_TIMEOUT_MS = 10_000;

/** How long a login wall has to persist, with no composer, before it is believed. */
const WALL_CONFIRM_MS = 2_000;

/** How long a filled composer has to show the prompt before the run says it did not take. */
const FILL_TIMEOUT_MS = 3_000;

/**
 * How long to give a provider's send button to arm before sending anyway.
 *
 * Gemini's button is enabled in the DOM before Angular has taken the input, and a click in that
 * window is silently dropped — the prompt sat in the box and the run reported it was never sent.
 * Live, the button arms within a few hundred milliseconds of the input event. Qwen's is the slow
 * one: it honours a send only once its session has loaded, about 1.5 s after a fresh load shows
 * the composer.
 */
const READY_TIMEOUT_MS = 4_000;

/** Once ready, how long the page has to go without DOM changes before the send — and the most that wait may take. */
const READY_SETTLE_MS = 200;
const READY_SETTLE_MAX_MS = 1_000;

/**
 * How long after sending the question has to show before the send is presumed lost and retried.
 * Live, every provider shows it within a second; the slowest seen was Claude at 1 s. Retrying is
 * safe past this point because a send that took has already cleared the composer (see
 * `sendAndVerify`), so a short window costs nothing but a moment on the rare lost send.
 */
const SEND_RETRY_AFTER_MS = 1_500;

/**
 * How long a send that emptied the composer is trusted before it is presumed lost after all.
 * Well past the slowest real send seen (1 s), so a taken send is never repeated; short enough
 * that a page which wiped the box without sending costs a few seconds, not the run.
 */
const SENT_GRACE_MS = 4_000;

/** How long after sending the question has to appear in the thread before the run gives up. */
const SEND_TIMEOUT_MS = 15_000;

/**
 * How long the answer has to stay unchanged once the provider says it is done.
 *
 * Short, because the provider's own signal is the load-bearing one; this is insurance against a
 * last block rendered a beat after the Stop button went. In a background tab the single timer it
 * arms rounds up to about a second.
 */
const QUIET_MS = 300;

/** How long the page has to keep looking finished, after the answer has gone quiet, before it is believed. */
const DONE_STABLE_MS = 750;

/** Does `check` hold for the whole of `ms`, re-tested on every DOM change? */
async function staysTrue(check: () => boolean, ms: number, deadline: Deadline): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!check()) return false;
    if (deadline.expired()) return true;
    await nextChange(Math.min(100, until - Date.now()));
  }
  return check();
}

/**
 * The composer, or the reason there is none.
 *
 * A login route has no composer, and waiting the full ten seconds to say so is a poor way to tell
 * a person to sign in. So the wait also ends when the page shows a login wall — but the wall must
 * then still be there, with no composer, a couple of seconds later: a fresh load can show a guest
 * header for a moment before the session and the composer arrive.
 */
async function findComposer(spec: ProviderSpec): Promise<HTMLElement> {
  const present = () => document.querySelector<HTMLElement>(spec.composer);
  const missing = `Timeout waiting for selector: ${spec.composer}`;
  await pollUntil(() => Boolean(present()) || (spec.loginWall?.() ?? false), {
    deadline: new Deadline(COMPOSER_TIMEOUT_MS),
    message: missing,
  });
  if (!present()) {
    await pollUntil(() => Boolean(present()), { deadline: new Deadline(WALL_CONFIRM_MS), message: missing })
      .catch(() => assertSignedIn(spec));
  }
  const composer = present();
  if (!composer) throw new Error(missing);
  return composer;
}

/** Fail with a message the error classifier reads as `NOT_LOGGED_IN` when the page shows a login wall. */
function assertSignedIn(spec: ProviderSpec): void {
  if (spec.loginWall?.()) {
    throw new Error(`${spec.name} is not signed in in this browser. Sign in to ${spec.name} in this browser profile, then try again.`);
  }
}

/** Whatever part of the run's budget is left, capped at `ms`. */
function within(deadline: Deadline, ms: number): Deadline {
  return new Deadline(Math.min(ms, deadline.remaining()));
}

/** A message id that is unique enough for the chat page's keys. */
export function messageId(role: string): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 11)}-${role}`;
}

/**
 * Put the prompt in the composer, prove it is there, and give the send control time to arm.
 *
 * An empty composer is the failure that used to cost a whole run — Return on an empty box sends
 * nothing, and the answer wait could not tell that from a slow answer — so the fill is checked. The
 * arming wait is for a provider whose framework enables its send button a beat after the input
 * event; sending inside that beat is dropped.
 */
async function fill(spec: ProviderSpec, composer: () => HTMLElement, prompt: string, deadline: Deadline): Promise<void> {
  composer().focus();
  fillComposer(composer(), prompt);

  if (prompt.trim()) {
    await pollUntil(() => Boolean(composerText(composer()).trim()), {
      deadline: within(deadline, FILL_TIMEOUT_MS),
      intervalMs: 100,
      message: `${spec.name} did not accept the prompt into its input box`,
    });
  }

  if (spec.ready) {
    await pollUntil(spec.ready, { deadline: within(deadline, READY_TIMEOUT_MS), intervalMs: 100, message: 'not ready' })
      .catch(() => console.log(`${spec.name} send control did not arm in time; sending anyway.`));

    // Qwen re-mounts its composer as its session finishes loading — the very moment it becomes
    // ready — and the text put in before that goes with it. So the page is given a beat to finish
    // that, and the composer is filled again if it came back empty, before the send.
    await waitForQuiet(document.body, READY_SETTLE_MS, within(deadline, READY_SETTLE_MAX_MS));
    if (prompt.trim() && !composerText(composer()).trim()) {
      console.log(`${spec.name}: the composer was reset while arming; filling again.`);
      fillComposer(composer(), prompt);
      await pollUntil(() => Boolean(composerText(composer()).trim()), {
        deadline: within(deadline, FILL_TIMEOUT_MS),
        intervalMs: 100,
        message: `${spec.name} did not accept the prompt into its input box`,
      });
    }
  }
}

/**
 * Send the prompt, and keep sending until the page shows it took.
 *
 * A single click or Return can be dropped. Qwen's freshly loaded app ignores a send for a moment
 * after it has rendered its send button; a button can be enabled in the DOM before its framework
 * has armed it; a remount can swallow the input event. The page then looks exactly like this: the
 * prompt sitting in the box, nothing happening — which was "the prompt is typed but never sent",
 * reported as a send timeout fifteen seconds later.
 *
 * So the send is verified, and tried again if it did not take: filled afresh (a lost input event is
 * lost with it) and sent by the other route, the provider's own control and Return in turn. The
 * tell that makes retrying safe is the composer: every provider clears it the instant a send takes,
 * so a box still holding the text means the send was lost, and a box that has emptied means it
 * took and the thread is merely slow to show it — in which case this waits, because a second send
 * would ask the question twice.
 */
async function sendAndVerify(
  spec: ProviderSpec,
  composer: () => HTMLElement,
  prompt: string,
  sent: () => boolean,
  deadline: Deadline,
): Promise<void> {
  const sendDeadline = within(deadline, SEND_TIMEOUT_MS);
  const failure = `${spec.name} did not send the prompt`;

  for (let attempt = 1; ; attempt += 1) {
    if (attempt % 2 === 1) (spec.send ?? pressEnter)(composer());
    else pressEnter(composer());

    try {
      await pollUntil(sent, { deadline: within(sendDeadline, SEND_RETRY_AFTER_MS), message: failure });
      return;
    } catch {
      assertSignedIn(spec);
      if (sendDeadline.expired()) throw new Error(failure);
      if (!composerText(composer()).trim()) {
        // Probably taken and slow to show — but a page can also empty the box without sending, as
        // Qwen does when it re-mounts the composer as its session loads. So the benefit of the
        // doubt is bounded: nothing within the grace period means the text is gone and so is the
        // send, and it is filled and sent again.
        try {
          await pollUntil(sent, { deadline: within(sendDeadline, SENT_GRACE_MS), message: failure });
          return;
        } catch {
          if (sendDeadline.expired()) throw new Error(failure);
        }
      }
      console.log(`${spec.name}: send attempt ${attempt} did not take; filling again.`);
      await fill(spec, composer, prompt, deadline);
    }
  }
}

/**
 * @param generationTimeoutMs How long to wait for the answer. Passed down from the caller so a
 *   router job honours the timeout the router actually asked for; a hard-coded ceiling here would
 *   quietly give up before the layers above it did. Omitted by chat mode, which keeps the default.
 */
export async function runAgent(spec: ProviderSpec, prompt: string, generationTimeoutMs?: number): Promise<AgentResult> {
  const releaseWakeLock = keepTabAwake();
  const deadline = new Deadline(generationTimeoutMs ?? DEFAULT_GENERATION_TIMEOUT_MS);
  try {
    console.log('[1/4] Finding prompt input...');
    // Not checked up front: a fresh Qwen load shows its guest header for a moment before the
    // session arrives. The wall is judged where it has had time to be real — a composer that never
    // comes, or a send that keeps failing.
    const composer = await findComposer(spec);

    // The composer is looked up again at each step: several providers replace it when a send
    // moves the page from its home to a conversation URL.
    const currentComposer = () => document.querySelector<HTMLElement>(spec.composer) ?? composer;

    console.log('[2/4] Filling the prompt...');
    await fill(spec, currentComposer, prompt, deadline);

    // Counted BEFORE sending, so growth is evidence of this send and not of an earlier one.
    const questionsBefore = spec.questions();
    const answersBefore = spec.answers();
    const sent = () => spec.questions() > questionsBefore || spec.answers() > answersBefore || spec.generating();

    console.log(`[3/4] Sending and waiting for ${spec.name} to answer...`);
    await sendAndVerify(spec, currentComposer, prompt, sent, deadline);

    // Finished: a new answer exists, the provider's busy control has gone, and — where the provider
    // marks it — the answer is flagged final. Each alone is also what the page looks like a moment
    // before generation begins, or a moment before it ends.
    const done = () => spec.answers() > answersBefore && !spec.generating() && (spec.settled?.() ?? true);
    const timeout = `Timeout waiting for ${spec.name} to finish generating response`;

    /*
     * And it has to stay finished. The checks above run on every DOM change, which is sensitive
     * enough to catch a busy control that is re-rendered between two phases of an answer — Qwen's
     * Stop button blinks off for a frame between its thinking and its answer, and a read taken
     * then returned the first two lines of a three-line answer. So the page is required to keep
     * looking finished: the answer has to go quiet, and the busy control has to stay away through
     * a further short window, before the answer is read. A flicker restarts the wait.
     */
    for (;;) {
      await pollUntil(done, { deadline, message: timeout });
      // Brought into view, so a provider that renders lazily has rendered it.
      const answer = spec.lastAnswer();
      answer?.scrollIntoView?.({ block: 'end' });
      await waitForQuiet(answer, spec.quietMs ?? QUIET_MS, deadline, spec.quietIgnoresAttributes);
      if (await staysTrue(done, spec.stableMs ?? DONE_STABLE_MS, deadline)) break;
      if (deadline.expired()) throw new Error(timeout);
    }

    console.log('[4/4] Extracting chat data...');
    const chatLogs = spec.read();

    // A provider that renders the question lazily (Qwen) can show an empty bubble while the tab is
    // in the background. What was asked is known here, so the log says so.
    const lastQuestion = [...chatLogs].reverse().find((m) => m.role === 'user');
    if (lastQuestion && !lastQuestion.text) lastQuestion.text = prompt;
    const answers = chatLogs.filter((m) => m.role === 'assistant');
    const lastResponse = answers[answers.length - 1] ?? null;

    console.log(`Successfully completed ${spec.name} interaction.`);
    return { success: true, lastResponse, chatLogs };
  } catch (error) {
    console.error(`${spec.name} Agent Error:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    releaseWakeLock();
  }
}
