import { getSettings, getState, saveState } from './settings';

/** One notification per problem, at most every 6 hours. */
export async function notify(key: string, title: string, message: string) {
  const [{ notify: on }, { notified }] = await Promise.all([getSettings(), getState()]);
  if (!on || Date.now() - (notified[key] ?? 0) < 6 * 3_600_000) return;
  await saveState((s) => ({ notified: { ...s.notified, [key]: Date.now() } }));
  await chrome.notifications.create(key, { type: 'basic', iconUrl: chrome.runtime.getURL('/icon/128.png'), title, message }).catch(() => undefined);
}
