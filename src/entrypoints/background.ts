import { listen } from '@/lib/actions';
import { keepAlive } from '@/lib/async';
import { log } from '@/lib/db';
import { recover, tick } from '@/lib/engine';
import { getSettings, saveSettings } from '@/lib/settings';
import { closeLane, windowBusy, type Lane } from '@/lib/window';

export default defineBackground(() => {
  const wake = () => void recover().then(tick).catch(console.error);
  listen();

  // One alarm drives everything; what is due is in the database, so a restart changes nothing.
  void chrome.alarms.get('tick').then(async (a) => { if (!a) await chrome.alarms.create('tick', { periodInMinutes: 0.5 }); });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === 'tick') wake();
    else if (a.name.startsWith('close:') && !windowBusy()) void closeLane(a.name.slice(6) as Lane);
  });
  chrome.runtime.onStartup.addListener(wake);
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') });
  });
  chrome.commands.onCommand.addListener((c) => {
    if (c !== 'pause') return;
    void saveSettings((s) => ({ paused: !s.paused })).then((s) => { void log('info', s.paused ? 'Paused by keyboard.' : 'Resumed by keyboard.'); if (!s.paused) wake(); });
  });
  chrome.notifications.onClicked.addListener((id) => {
    chrome.notifications.clear(id);
    void chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') });
  });

  const awake = async () => {
    if (!chrome.power) return;
    const s = await getSettings();
    if (s.keepAwake && s.setupDone && !s.paused) chrome.power.requestKeepAwake('system');
    else chrome.power.releaseKeepAwake();
  };
  chrome.storage.onChanged.addListener((c) => { if (c.settings) void awake(); });
  void awake();
  // The page that asked may wait minutes for an answer from an AI account.
  chrome.runtime.onMessage.addListener(() => { void keepAlive(() => new Promise((r) => setTimeout(r, 25_000))); return false; });
});
