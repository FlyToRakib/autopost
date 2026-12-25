// Posting to every kind of channel, the three modes, results, and 100 posts a day.
import { check, done, launch, limit, reach, seed, sleep, step, suite, user } from './lib.mjs';
import { PAGE, startSites } from './sites.mjs';

suite('publish');
const sites = await startSites();
const { state } = sites;
const b = await launch(sites.port);
step.page = b;
limit(200, () => b.close());
const u = user(b);
await seed(b, { sources: 2 });
await b.call('gather');
const once = (p) => check([...state.posts, ...state.pending].filter((x) => x.text === p.text && x.place !== 'api').length === 1, `sent ${[...state.posts, ...state.pending].filter((x) => x.text === p.text).length} times`);

/** Forgets earlier posts, so the six stories are free again. */
const fresh = () => b.js(`new Promise(ok=>{const q=indexedDB.open('autopost');q.onsuccess=()=>{const t=q.result.transaction(['posts','aiCalls'],'readwrite');t.objectStore('posts').clear();t.objectStore('aiCalls').clear();t.oncomplete=()=>{q.result.close();ok(1)}}})`);

await step('Page through Business Suite', async () => { const p = await b.call('postNow', { channelId: 'c_page' }); const r = await reach(b, p.id, 'published'); once(r); check(state.posts.at(-1).place === 'page' && r.link, 'wrong place or no link'); });
await step('group: waits for the admin, then is found', async () => {
  state.approval = true;
  const p = await b.call('postNow', { channelId: 'c_group' });
  await reach(b, p.id, 'pending_approval');
  await b.call('tick'); await sleep(5000);
  check(state.pending.length === 1, 'not pending');
  state.posts.push(...state.pending.splice(0));
  state.approval = false;
  once(await reach(b, p.id, 'published'));
});
await step('own profile', async () => { const p = await b.call('postNow', { channelId: 'c_profile' }); once(await reach(b, p.id, 'published')); check(state.posts.at(-1).place === 'profile', 'wrong place'); });
await step('webhook is signed and tested before it is added', async () => {
  await u.go('channels');
  await b.js('location.reload()'); await sleep(900);
  await u.click('Add channel'); await u.click('Webhook'); await u.fill('Address', 'https://hook.example.com/in'); await u.fill('Name', 'My app'); await u.fill('Secret', 'top-secret'); await u.click('Check and add');
  await u.sees('Added “My app”');
  const c = (await b.all('channels')).find((x) => x.type === 'webhook');
  await b.put('channels', [{ ...c, minScore: 0, fill: true, breaking: false, nextSlotAt: Date.now() + 9e6 }]);
  const p = await b.call('postNow', { channelId: c.id });
  await reach(b, p.id, 'published');
  const h = state.hooks.at(-1);
  check(h.body.event === 'post.ready' && h.body.id === p.id && h.body.text === p.text, 'wrong content');
  check(sites.validSignature(h, 'top-secret'), 'signature is wrong');
});
await step('official API: bad token explained, good token posts', async () => {
  await u.click('Add channel'); await u.click('Facebook Page (official API)'); await u.fill('Page access token', 'bad'); await u.click('Check and add');
  await u.sees('expired or is not valid');
  await u.fill('Page access token', 'good-token'); await u.click('Check and add'); await u.sees('Added “Api Page”');
  const c = (await b.all('channels')).find((x) => x.type === 'page_api');
  await b.put('channels', [{ ...c, minScore: 0, fill: true, breaking: false, nextSlotAt: Date.now() + 9e6 }]);
  const p = await b.call('postNow', { channelId: c.id });
  check((await reach(b, p.id, 'published')).externalId === state.posts.at(-1).id, 'no ID');
});
await step('results are read and shown', async () => {
  const p = (await b.all('posts')).find((x) => x.channelId === 'c_page' && x.state === 'published');
  await b.put('posts', [{ ...p, resultAt: 1 }]);
  await b.setStore('state', { nextVisitAt: 0 });
  for (let i = 0; i < 25 && !(await b.all('posts')).find((x) => x.id === p.id).results.length; i++) { await b.call('tick'); await sleep(800); }
  const r = (await b.all('posts')).find((x) => x.id === p.id).results[0];
  check(r?.likes === 40 && r.comments === 12 && r.shares === 3, `read ${JSON.stringify(r)}`);
});
await step('practice publishes nothing', async () => {
  // By day the new channels post by themselves too and use up the six stories.
  await b.put('channels', (await b.all('channels')).map((c) => ({ ...c, nextSlotAt: Date.now() + 9e6 })));
  await fresh();
  await b.setStore('settings', { mode: 'practice' });
  const n = state.clicks;
  const p = await b.call('postNow', { channelId: 'c_page' });
  await reach(b, p.id, 'practice');
  check(state.clicks === n, 'it clicked Post');
});
await step('review: waits, can be edited, goes out after approval', async () => {
  await fresh();
  await b.setStore('settings', { mode: 'review' });
  const n = state.clicks;
  const p = await b.call('postNow', { channelId: 'c_page' });
  check(p.state === 'waiting_review', p.state);
  await b.call('tick'); await sleep(1500);
  check(state.clicks === n, 'posted without approval');
  await u.go('posts'); await b.js('location.reload()'); await sleep(900);
  await u.click(p.topicLabel).catch(async () => b.js(`document.querySelector('.card button').click()`));
  await u.click('Edit'); await u.fill('Post text', `${p.text}\n\nসবাই ভালো থাকুন 🙂`); await u.click('Save text'); await u.sees('Edited by you'); await b.shot('review', false);
  await u.click('Approve');
  const r = await reach(b, p.id, 'published');
  check(state.posts.at(-1).text === r.text && /ভালো থাকুন 🙂/.test(r.text), `published: ${state.posts.at(-1).text}`);
  await b.setStore('settings', { mode: 'autopilot' });
});
await step('100 posts a day: planned one after another, one decision for several posts', async () => {
  await fresh();
  const hook = (await b.all('channels')).find((x) => x.type === 'webhook');
  const n = state.hooks.length;
  await b.put('channels', [{ ...hook, postsPerDay: 100, slowStartDays: 0, from: '00:00', to: '00:00', nextSlotAt: Date.now() + 1000 }]);
  for (let i = 0; i < 70 && state.hooks.length < n + 3; i++) {
    const c = (await b.all('channels')).find((x) => x.id === hook.id);
    // Time passes faster in this test.
    if (c.nextSlotAt > Date.now() + 5000) { check(c.nextSlotAt - Date.now() < 25 * 60e3, `next post in ${Math.round((c.nextSlotAt - Date.now()) / 60e3)} min`); await b.put('channels', [{ ...c, nextSlotAt: Date.now() + 500 }]); }
    await b.call('tick'); await sleep(500);
  }
  check(state.hooks.length >= n + 3, `only ${state.hooks.length - n} posts`);
  check(new Set(state.hooks.slice(n).map((h) => h.body.topic)).size === state.hooks.length - n, 'a topic was repeated');
  const calls = await b.all('aiCalls');
  check(calls.filter((c) => c.task === 'Decide').length === 1, `${calls.filter((c) => c.task === 'Decide').length} decisions`);
});
await step('no errors on the pages', async () => check(!b.errors.length, b.errors.join('; ')));
await b.close(); sites.close(); done(); process.exit();
