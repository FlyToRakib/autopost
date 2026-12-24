// Starts Chromium with the extension and uses it only through its own pages, like a person does.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

export const OUT = resolve('test-output');
mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function browserPath() {
  if (process.env.CHROME) return process.env.CHROME;
  if (existsSync(chromium.executablePath())) return chromium.executablePath();
  // Any Chromium that Playwright installed before.
  const root = join(homedir(), 'Library/Caches/ms-playwright');
  for (const d of existsSync(root) ? readdirSync(root).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse() : []) {
    const p = join(root, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  throw new Error('No Chromium found. Run: npx playwright install chromium');
}

export async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let id = 0;
  const waits = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { waits.get(m.id)?.(m); waits.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const cdp = (method, params = {}) => new Promise((ok, no) => { const n = ++id; const t = setTimeout(() => no(new Error(`${method} did not answer`)), 60_000); waits.set(n, (m) => { clearTimeout(t); ok(m); }); ws.send(JSON.stringify({ id: n, method, params })); });
  await cdp('Runtime.enable');
  const js = async (expression) => {
    const m = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return m.result?.result?.value;
  };
  return { cdp, js, errors, close: () => ws.close() };
}

export async function launch(sitePort, { keep, ext = 'dist/chrome-mv3-test', headed = !!process.env.HEADED, real = false } = {}) {
  const profile = keep ?? mkdtempSync(join(tmpdir(), 'autopost-e2e-'));
  const dir = resolve(ext);
  const proc = spawn(browserPath(), [
    `--user-data-dir=${profile}`, `--load-extension=${dir}`, `--disable-extensions-except=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--window-size=1280,900',
    ...(headed ? [] : ['--headless=new']), ...(real ? [] : [`--host-resolver-rules=MAP * 127.0.0.1:${sitePort}, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors']), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((ok, no) => { let t = ''; proc.stderr.on('data', (d) => { t += d; const m = t.match(/127\.0\.0\.1:(\d+)\/devtools/); if (m) ok(m[1]); }); setTimeout(() => no(new Error('Chromium did not start')), 20_000); });
  const list = () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  let extId;
  for (let i = 0; i < 80 && !extId; i++) { await sleep(250); extId = (await list()).find((t) => t.url.startsWith('chrome-extension://') && /background|dashboard/.test(t.url))?.url.split('/')[2]; }
  if (!extId) throw new Error('The extension did not start');
  let target = keep ? null : await (async () => { for (let i = 0; i < 40; i++) { const t = (await list()).find((x) => x.type === 'page' && x.url.includes('dashboard.html')); if (t) return t; await sleep(250); } return null; })();
  if (!keep && !target) throw new Error('The dashboard did not open after install');
  const openPage = (path) => fetch(`http://127.0.0.1:${port}/json/new?chrome-extension://${extId}/${path}`, { method: 'PUT' }).then((r) => r.json());
  target ??= await openPage('dashboard.html');
  const c = await connect(target.webSocketDebuggerUrl);
  await c.cdp('Page.enable');
  // A person using the page has it in focus, also when another window is in front during a test.
  await c.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  const size = (width, height = 900, mobile = false) => c.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await size(1280);
  const b = {
    ...c, list, extId, profile, openPage, size,
    async shot(name, full = true) {
      const h = full ? Math.min(4000, await c.js('document.documentElement.scrollHeight')) : 900;
      const { result } = await c.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, ...(full && { clip: { x: 0, y: 0, width: await c.js('innerWidth'), height: h, scale: 1 } }) });
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(result.data, 'base64'));
    },
    async until(expression, ms = 15_000, what = expression) { const end = Date.now() + ms; while (Date.now() < end) { const v = await c.js(expression).catch(() => null); if (v) return v; await sleep(200); } throw new Error(`Timed out waiting for: ${what}`); },
    /** Database reads and small time jumps, so a test does not wait for hours. */
    all: (table) => c.js(`new Promise((ok,no)=>{const q=indexedDB.open('autopost');q.onerror=()=>no(q.error);q.onsuccess=()=>{const r=q.result.transaction('${table}').objectStore('${table}').getAll();r.onsuccess=()=>{ok(r.result);q.result.close()}}})`),
    put: (table, rows) => c.js(`new Promise((ok,no)=>{const q=indexedDB.open('autopost');q.onsuccess=()=>{const t=q.result.transaction('${table}','readwrite');for(const r of ${JSON.stringify(rows)})t.objectStore('${table}').put(r);t.oncomplete=()=>{ok(true);q.result.close()};t.onerror=()=>no(t.error)}})`),
    store: (key) => c.js(`chrome.storage.local.get('${key}').then(r=>r['${key}'])`),
    async setStore(key, patch) { await c.js(`chrome.storage.local.get('${key}').then(r=>chrome.storage.local.set({${key}:{...r['${key}'],...${JSON.stringify(patch)}}}))`); },
    call: (action, input) => c.js(`chrome.runtime.sendMessage(${JSON.stringify({ action, input })}).then(r=>{if(!r||!r.ok)throw new Error(r&&r.error);return r.data})`),
    async close(keepProfile) { c.close(); proc.kill(keepProfile === 'crash' ? 'SIGKILL' : 'SIGTERM'); await sleep(1200); if (!keepProfile) try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Still closing. */ } },
  };
  return b;
}

/** Finds by visible words or label, then clicks, types or chooses. */
export function user(b) {
  const q = JSON.stringify;
  const root = `([...document.querySelectorAll('dialog[open]')].pop()??document)`;
  const find = `((sel,text)=>{const l=[...${root}.querySelectorAll(sel)].filter(e=>!e.disabled&&e.offsetParent);const n=e=>(e.getAttribute('aria-label')||e.innerText||'').trim();return l.find(e=>n(e)===text)??l.find(e=>n(e).startsWith(text))})`;
  const field = `((label)=>{const a=${root}.querySelector('[aria-label="'+label+'"]');if(a&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))return a;const l=[...${root}.querySelectorAll('label')].find(x=>x.innerText.trim().startsWith(label));return l&&l.querySelector('input,select,textarea')})`;
  return {
    async click(text, sel = 'button,a,summary,[role=radio],[role=switch],[role=tab],label') { await b.until(`!!${find}(${q(sel)},${q(text)})`, 10_000, `“${text}” to click`); await b.js(`${find}(${q(sel)},${q(text)}).click()`); await sleep(150); },
    async fill(label, value) {
      await b.until(`!!${field}(${q(label)})`, 8000, `field “${label}”`);
      await b.js(`(()=>{const e=${field}(${q(label)});e.focus();const p={SELECT:HTMLSelectElement,TEXTAREA:HTMLTextAreaElement}[e.tagName]??HTMLInputElement;Object.getOwnPropertyDescriptor(p.prototype,'value').set.call(e,${q(String(value))});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`);
      await sleep(120);
      await b.js(`(${field}(${q(label)}))?.blur()`);
      await sleep(200);
    },
    sees: (text, ms = 10_000) => b.until(`document.body.innerText.includes(${q(text)})`, ms, `text “${text}”`),
    go: async (hash) => { await b.js(`location.hash=${q(hash)}`); await sleep(500); },
  };
}

let failed = 0;
let stopped = false;
const cleanup = [];
const quit = async () => { for (const c of cleanup) await c().catch(() => undefined); process.exit(1); };
/** A run never hangs: after this time it stops and says so. */
export const limit = (sec, ...c) => { cleanup.push(...c); setTimeout(() => { console.log(`[${prefix}] STOPPED after ${sec}s`); void quit(); }, sec * 1000).unref(); };
let prefix = '';
export const suite = (name) => { prefix = name; };
export async function step(name, work, b) {
  if (stopped) return;
  const t = Date.now();
  try { await work(); console.log(`  ok   [${prefix}] ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); }
  catch (e) {
    failed++;
    stopped = !process.env.GO_ON;
    console.log(`  FAIL [${prefix}] ${name}: ${e.message}`);
    const p = b ?? step.page;
    if (p) { await p.shot(`fail-${prefix}-${name.replace(/\W+/g, '-').slice(0, 40)}`).catch(() => undefined); console.log('       page:', await p.js(`location.hash+' | '+document.body.innerText.slice(0,500).replace(/\\n+/g,' / ')`).catch(String), p.errors.slice(-3)); console.log('       log:', (await p.all('activity').catch(() => [])).slice(-6).map((a) => a.text)); }
  }
}
export const check = (ok, what) => { if (!ok) throw new Error(what); };
export const done = () => { console.log(failed ? `[${prefix}] ${failed} FAILED` : `[${prefix}] ALL PASSED`); process.exitCode = failed ? 1 : 0; };
/** Quick reading, so a test visit takes seconds. */
export const QUICK = { pace: 'custom', minGap: 1, maxGap: 1, limit: 0, from: '00:00', to: '00:00', days: [0, 1, 2, 3, 4, 5, 6], jitterMin: 0, breaks: false, breakEvery: [8, 15], breakMin: [5, 15], settleSec: [1, 1], scrollSec: [1, 1], screens: [2, 2] };

/** A finished setup with three channels and quick timing, so each part can start alone. */
export async function seed(b, { history = false, settings = {}, channels = {}, sources = 4 } = {}) {
  const now = Date.now();
  await b.until('typeof chrome.storage.local.get==="function"');
  await sleep(500);
  const base = { enabled: true, postsPerDay: 100, when: 'ai', times: ['09:00'], from: '00:00', to: '00:00', days: [0, 1, 2, 3, 4, 5, 6], gapMin: 0, gapMax: 0, busyFrom: '', busyTo: '', minScore: 20, postsPerTopic: 1, cooldownHours: 24, breaking: false, slowStartDays: 0, fill: true, style: null, secret: '', nextSlotAt: now + 3 * 3600e3, createdAt: now - 9 * 864e5, health: 'ok', message: '', failures: 0, ...channels };
  await b.put('channels', [
    { ...base, id: 'c_page', type: 'page', name: 'My News Page', url: 'https://www.facebook.com/mynewspage', targetId: '555000111' },
    { ...base, id: 'c_group', type: 'group', name: 'City Talk Group', url: 'https://www.facebook.com/groups/777000222', targetId: '777000222' },
    { ...base, id: 'c_profile', type: 'profile', name: 'Test Person', url: 'https://www.facebook.com/profile.php?id=1000001', targetId: '1000001' },
  ]);
  const src = { place: null, trust: 'normal', important: false, use: 'facts', enabled: true, everyMin: 0, nextAt: 0, lastReadAt: 0, lastFound: 0, failures: 0, health: 'new', message: '', normal: 0, normalSamples: 0, createdAt: now - 5 * 864e5 };
  await b.put('sources', [
    { ...src, id: 's_news', kind: 'news', url: 'https://news.google.com/rss?hl=en&gl=US&ceid=US:en', name: 'Google News' }, { ...src, id: 's_rss', kind: 'rss', url: 'https://feed-one.example.com/rss.xml', name: 'Feed One' },
    { ...src, id: 's_fb1', kind: 'facebook', place: 'page', url: 'https://www.facebook.com/source1', name: 'Source One' }, { ...src, id: 's_fb2', kind: 'facebook', place: 'page', url: 'https://www.facebook.com/source2', name: 'Source Two' },
  ].slice(0, sources));
  if (history) {
    const posts = [];
    for (let i = 0; i < 24; i++) {
      const at = now - (i + 1) * 13 * 3600e3;
      const ang = ['question', 'story', 'critic', 'explainer'][i % 4];
      const n = 40 + ((i * 37) % 90) + (24 - i) * 3;
      posts.push({ id: `p_old${i}`, channelId: ['c_page', 'c_group'][i % 2], topicId: `t_old${i}`, topicLabel: ['Rice price before the festival', 'Night train to Cox’s Bazar', 'Young inventors win a science prize', 'New rule for school bags'][i % 4], category: ['economy', 'daily life', 'achievement', 'education'][i % 4], state: 'published', text: 'An earlier post about daily life, written to fill this page with something to read.', angle: ang, emotion: ['concern', 'joy', 'pride', 'curiosity'][i % 4], reason: 'Many readers live this every day.', score: 70, signals: null, facts: [], checks: [{ name: 'Facts', ok: true, note: 'Every number, quote and name is in the sources.' }], provider: 'ChatGPT', dueAt: at, createdAt: at, writtenAt: at, submittedAt: at, publishedAt: at, link: 'https://www.facebook.com/x', externalId: `x${i}`, message: '', verifyCount: 0, verifyAt: 0, manual: false, breaking: false, resultStep: 4, resultAt: 0, results: [{ at: at + 864e5, hours: 24, likes: n * 3, comments: n, shares: Math.round(n / 5) }], ratio: 1 });
    }
    posts.push({ ...posts[0], id: 'p_wait', topicLabel: 'Bridge toll changes next week', state: 'waiting_review', publishedAt: 0, submittedAt: 0, results: [], link: '', dueAt: now + 600e3, createdAt: now, resultStep: 0 }, { ...posts[0], id: 'p_drop', topicLabel: 'Bank loan news', state: 'dropped', publishedAt: 0, submittedAt: 0, results: [], link: '', dueAt: now - 600e3, createdAt: now, message: 'These numbers are not in the sources: 45.', checks: [{ name: 'Facts', ok: false, note: 'These numbers are not in the sources: 45.' }] });
    await b.put('posts', posts);
  }
  const s = { setupDone: true, riskAccepted: true, paused: false, mode: 'autopilot', practiceUntil: 0, theme: 'light', country: 'US', newsLanguage: 'en', reading: QUICK, ai: { order: ['openai_compat'], api: { openai_compat: { key: 'test-key', model: 'fake', baseUrl: 'https://api.fake-ai.com/v1' } }, callsPerDay: 0, tokensPerDay: 0 }, ...settings };
  await b.setStore('settings', s);
  await b.setStore('settings', { style: { language: 'English', voice: 'Clear and warm.', topics: [], blocked: [], emotions: ['hope', 'joy', 'concern', 'curiosity', 'empathy', 'sadness'], angles: ['question', 'story'], minWords: 30, maxWords: 90, emoji: 2, hashtags: 2, sensitive: { politics: 'neutral', religion: 'skip', crime: 'post', courts: 'neutral', ethnic: 'skip' } } });
}
/** Waits until a post reaches a state, waking the engine and skipping its waiting times. */
export async function reach(b, id, want, ms = 45_000) {
  const end = Date.now() + ms;
  let p;
  while (Date.now() < end) {
    p = (await b.all('posts')).find((x) => x.id === id);
    if ([].concat(want).includes(p?.state)) return p;
    if (['uncertain', 'pending_approval'].includes(p?.state) && p.verifyAt > Date.now()) await b.js(`new Promise(ok=>{const q=indexedDB.open('autopost');q.onsuccess=()=>{const t=q.result.transaction('posts','readwrite');const s=t.objectStore('posts');s.get('${id}').onsuccess=e=>{const x=e.target.result;if(x&&x.state==='${p.state}')s.put({...x,verifyAt:1})};t.oncomplete=()=>{q.result.close();ok(1)}}})`);
    await b.call('tick');
    await sleep(700);
  }
  throw new Error(`The post is “${p?.state}” (${p?.message}), not “${want}”`);
}
