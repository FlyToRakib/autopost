import { KeyedMutex, sleep } from './async';
import { EDITOR_TEXT_EVENT } from '@/ai/web/revoye/editor';

// One work window with a tab for Facebook, one for websites and one for the AI account.
// Autopost never uses the user's own tabs. Only one of them is driven at a time, because
// Chrome draws only the tab in front, and pages stop loading when they are not drawn.

export type Lane = 'fb' | 'web' | `ai:${string}`;
interface Work { windowId: number | null; lanes: Record<string, number> }

const mutex = new KeyedMutex();
/** Holds the work window for one job. */
export const withWindow = <T>(job: () => Promise<T>) => mutex.run('window', job);
export const windowBusy = () => mutex.isBusy('window');

async function getWork(): Promise<Work> {
  return ((await chrome.storage.session.get('work')).work as Work | undefined) ?? { windowId: null, lanes: {} };
}
const setWork = (work: Work) => chrome.storage.session.set({ work });

export async function openLane(lane: Lane, url: string): Promise<number> {
  let work = await getWork();
  const alive = work.windowId !== null && (await chrome.windows.get(work.windowId).then(() => true, () => false));
  let tabId: number | undefined;
  if (!alive) {
    const win = await chrome.windows.create({ url, focused: false, width: 1100, height: 860, type: 'normal' });
    tabId = win?.tabs?.[0]?.id;
    work = { windowId: win!.id!, lanes: {} };
  } else {
    const known = work.lanes[lane];
    const tab = known === undefined ? null : await chrome.tabs.get(known).catch(() => null);
    if (tab && tab.windowId === work.windowId) {
      tabId = tab.id!;
      // Same address: reload, so counts and posts are fresh.
      if (tab.url === url) await chrome.tabs.reload(tabId);
      else await chrome.tabs.update(tabId, { url, active: true });
    } else tabId = (await chrome.tabs.create({ windowId: work.windowId!, url, active: true })).id!;
  }
  await setWork({ ...work, lanes: { ...work.lanes, [lane]: tabId! } });
  await chrome.tabs.update(tabId!, { active: true, muted: true, autoDiscardable: false }).catch(() => undefined);
  await sleep(400);
  const end = Date.now() + 45_000;
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId!).catch(() => null);
    if (!tab) throw new Error('The work window was closed.');
    if (tab.status === 'complete') return tabId!;
    await sleep(300);
  }
  return tabId!;
}

export const tabUrl = async (tabId: number) => (await chrome.tabs.get(tabId).catch(() => null))?.url ?? '';

export async function closeLane(lane: Lane) {
  const work = await getWork();
  const tabId = work.lanes[lane];
  if (tabId === undefined) return;
  delete work.lanes[lane];
  await setWork(work);
  await chrome.tabs.remove(tabId).catch(() => undefined);
}
/** Closes what an earlier worker left open. */
export async function closeWork() {
  const { windowId } = await getWork();
  await chrome.storage.session.remove('work');
  if (windowId !== null) await chrome.windows.remove(windowId).catch(() => undefined);
}

/** Runs a script with a time limit. A page that hangs is closed, so it can never block the other work. */
export async function inject<R>(what: unknown, ms = 30_000): Promise<R | undefined> {
  const s = what as chrome.scripting.ScriptInjection<unknown[], unknown>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(() => {
      void chrome.tabs.remove(s.target.tabId!).catch(() => undefined);
      no(new Error('The page did not answer in time.'));
    }, ms);
  });
  try { return (await Promise.race([chrome.scripting.executeScript(s), late]))[0]?.result as R | undefined; } finally { clearTimeout(timer); }
}
export async function run<A extends unknown[], R>(tabId: number, func: (...a: A) => R, ...args: A): Promise<Awaited<R>> {
  return (await inject<Awaited<R>>({ target: { tabId }, world: 'MAIN', func, args }).catch((e: Error) => {
    if (/cannot access|error page|must request permission/i.test(e.message)) throw new Error('The page did not load, or it moved to an address Autopost may not open.');
    if (/no tab|frame .* removed/i.test(e.message)) throw new Error('The work window was closed or the page changed.');
    throw e;
  })) as Awaited<R>;
}
export async function loadScript(tabId: number, file: string, globalName: string) {
  if (!(await inject<boolean>({ target: { tabId }, func: (n: string) => n in globalThis, args: [globalName] }))) await inject({ target: { tabId }, files: [file] });
}
/** When the page is covered and the user is away, bring the work window to the front so it can load. */
export async function showIfAway(tabId: number) {
  if ((await chrome.idle.queryState(60)) === 'active') return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) await chrome.windows.update(tab.windowId, { focused: true, state: 'normal' }).catch(() => undefined);
}

/** Page-world helper: sets text through the page's own editor (Lexical). `ai`: also keep a covered AI page answering. */
export const installHelpers = (tabId: number, ai: boolean) => run(tabId, pageHelpers, EDITOR_TEXT_EVENT, ai);
function pageHelpers(eventName: string, ai: boolean) {
  const w = window as any;
  if (ai && !w.__autopostAwake) {
    w.__autopostAwake = true;
    const set = (o: object, k: string, d: PropertyDescriptor) => { try { Object.defineProperty(o, k, { configurable: true, ...d }); } catch { /* Fixed by the page. */ } };
    set(document, 'hidden', { get: () => false });
    set(document, 'visibilityState', { get: () => 'visible' });
    set(document, 'hasFocus', { value: () => true, writable: true });
    for (const t of ['blur', 'visibilitychange']) for (const o of [window, document]) o.addEventListener(t, (e) => e.stopImmediatePropagation(), true);
  }
  if (w.__autopostEditor) return;
  w.__autopostEditor = true;
  document.addEventListener(eventName, (event) => {
    const editor = (event.target as any)?.__lexicalEditor;
    const text = (event as CustomEvent).detail;
    if (!editor || typeof text !== 'string') return;
    try {
      const children: object[] = [];
      text.split('\n').forEach((line, i) => {
        if (i > 0) children.push({ type: 'linebreak', version: 1 });
        if (line) children.push({ type: 'text', text: line, detail: 0, format: 0, mode: 'normal', style: '', version: 1 });
      });
      const state = editor.getEditorState().toJSON();
      state.root.children = [{ type: 'paragraph', children, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', version: 1 }];
      editor.setEditorState(editor.parseEditorState(state));
      event.preventDefault();
    } catch { /* The caller types instead. */ }
  }, true);
}
