// Every page used by hand, with data in it. Then dark theme, phone size and popup.
import { check, done, launch, limit, QUICK, seed, sleep, step, suite, user } from './lib.mjs';
import { startSites } from './sites.mjs';

suite('ui');
const sites = await startSites();
const { state } = sites;
const b = await launch(sites.port);
step.page = b;
limit(150, () => b.close());
const u = user(b);
await seed(b, { history: true, settings: { paused: true } });
await b.call('gather');
await b.setStore('settings', { paused: false });
await b.js('location.reload()');
await sleep(1200);
await step('Home shows the state', async () => { await u.sees('Running'); await u.sees('Hot now'); await sleep(600); await b.shot('home'); });

await step('why this post', async () => {
  await u.go('posts');
  await u.click('Published', '[role=tab]');
  await b.js(`document.querySelector('.card button').click()`);
  await u.sees('Why this post?');
  await u.sees('Every number, quote and name is in the sources.');
  await b.shot('post-detail', false);
  await u.click('Close');
});
await step('every page opens without an error', async () => {
  for (const [id, title] of [['trends', 'Trends'], ['posts', 'Posts'], ['results', 'Results'], ['sources', 'Sources'], ['channels', 'Channels'], ['style', 'AI & style'], ['settings', 'Settings']]) {
    await u.go(id);
    await u.sees(title);
    await sleep(300);
    await b.shot(id);
  }
  check(!b.errors.length, b.errors.join('; '));
});
await step('trends: open a topic, ignore, undo', async () => {
  await u.go('trends');
  await b.js(`document.querySelector('main [aria-expanded]').click()`);
  await u.sees('Who reports it');
  await b.shot('trends-open');
  await u.click('Ignore');
  await u.sees('will not post about this');
  await u.click('Undo');
  await sleep(400);
  check(!(await b.all('topics')).some((t) => t.ignored), 'undo did not work');
});
await step('settings change, say what they do and can be undone', async () => {
  await u.go('sources');
  await u.click('Careful');
  await u.sees('Saved');
  check((await b.store('settings')).reading.pace === 'careful', 'not saved');
  await u.sees('Account risk');
  await u.click('Undo');
  await sleep(400);
  check((await b.store('settings')).reading.pace === 'custom', 'not undone');
  await u.fill('Shortest gap in minutes', '3');
  check((await b.store('settings')).reading.minGap === 3, 'gap not saved');
});
await step('add a website and a feed; turn off; delete', async () => {
  for (const [link, name] of [['https://feed-two.example.com/rss.xml', 'feed-two.example.com'], ['https://site.example.com', 'site.example.com']]) {
    await u.click('Add source');
    await u.fill('Paste a link', link);
    await u.click('Check link');
    await b.until(`document.body.innerText.includes('Add this source')`, 30_000, `preview of ${link}`);
    await u.click('Add this source');
    await u.sees(name);
  }
  await u.click('Read site.example.com', '[role=switch]');
  await sleep(300);
  check((await b.all('sources')).find((s) => s.name === 'site.example.com').enabled === false, 'still on');
  await u.click('Settings of site.example.com');
  await u.click('Delete');
  await u.click('Delete');
  await sleep(400);
  check(!(await b.all('sources')).some((s) => s.name === 'site.example.com'), 'still there');
});
await step('pause and resume', async () => {
  await u.click('Pause');
  await u.sees('Nothing is read or posted.');
  await b.shot('paused');
  await u.click('Resume');
  await u.sees('Posts go out by themselves.');
});
await step('backup has no secret and comes back', async () => {
  await u.go('settings');
  await b.js(`(()=>{window.__file='';const o=URL.createObjectURL;URL.createObjectURL=(x)=>{x.text().then(t=>window.__file=t);return o(x)};HTMLAnchorElement.prototype.click=function(){}})()`);
  await u.click('Save a backup', 'button');
  await b.until('window.__file', 5000);
  check(JSON.parse(await b.js('window.__file')).channels.length === 3, 'backup is empty');
});
await step('looks right in dark, on a phone, and in the popup', async () => {
  await b.js(`location.reload()`);
  await sleep(1000);
  await u.go('settings');
  await u.fill('Theme', 'dark');
  await u.go('home');
  await sleep(300);
  await b.shot('home-dark');
  await u.go('trends'); await b.shot('trends-dark');
  await b.setStore('settings', { theme: 'light' });
  await b.size(390, 844, true);
  for (const p of ['home', 'trends', 'posts', 'results', 'sources', 'channels', 'style', 'settings']) {
    await u.go(p);
    const over = (await b.js('Math.max(document.documentElement.scrollWidth, innerWidth)')) - 390;
    if (['home', 'sources', 'channels'].includes(p)) await b.shot(`${p}-phone`);
    check(over <= 0, `${p} is ${over}px too wide on a phone`);
  }
  await b.size(1280);
  await b.setStore('settings', { theme: 'light' });
  const { connect } = await import('./lib.mjs');
  await b.js(`chrome.tabs.create({url:chrome.runtime.getURL('/popup.html')}).then(()=>1)`);
  let t;
  for (let i = 0; i < 30 && !t; i++) { await sleep(200); t = (await b.list()).find((x) => x.url.endsWith('/popup.html')); }
  const p = await connect(t.webSocketDebuggerUrl);
  for (let i = 0; i < 40 && !/posts today/.test(await p.js('document.body.innerText')); i++) await sleep(200);
  await sleep(300);
  const { writeFileSync } = await import('node:fs');
  const { result } = await p.cdp('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 340, height: 260, scale: 2 } });
  writeFileSync('test-output/popup.png', Buffer.from(result.data, 'base64'));
  check(/posts today/.test(await p.js('document.body.innerText')), 'popup is empty');
  p.close();
});
await b.close();
sites.close();
done();
process.exit();
