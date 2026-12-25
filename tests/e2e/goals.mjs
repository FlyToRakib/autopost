// Goals, made and used by hand: political humour, one source to one channel, predictions, and all of them together.
import { check, done, launch, limit, reach, seed, sleep, step, suite, user } from './lib.mjs';
import { startSites } from './sites.mjs';

const part = process.argv[2] ?? 'a';
suite(`goals ${part}`);
const sites = await startSites();
const { state } = sites;
const b = await launch(sites.port);
step.page = b;
limit(150, () => b.close());
const u = user(b);
await seed(b, { sources: 2 });
await b.call('gather');
await b.js('location.reload()');
await sleep(1000);
const goalOf = async (name) => (await b.all('goals')).find((g) => g.name === name);
const postsOf = async (name) => (await b.all('posts')).filter((p) => p.goalName === name);
/** Lets the engine work, as its own clock would, until something is true. */
async function wait(what, test, ms = 40_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await test(); if (v) return v; await b.call('tick'); await sleep(600); } throw new Error(`Timed out: ${what}`); }
const soon = async (name) => { const g = await goalOf(name); await b.put('goals', [{ ...g, nextSlotAt: Date.now() + 1000 }]); };


if (part === 'a') {
await step('without a goal the page explains itself and offers beginnings', async () => {
  await u.go('goals');
  await u.sees('Choose a first goal');
  await u.sees('Your normal trending posts continue');
  await b.shot('goals-empty');
});
await step('Escape never throws away typed text without asking', async () => {
  const esc = async () => { for (const type of ['rawKeyDown', 'keyUp']) await b.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400); };
  const open = () => b.js(`!!document.querySelector('dialog[open]')`);
  await b.js(`window.asked=0;window.answer=false;window.confirm=()=>{window.asked++;return window.answer}`);
  await u.click('Start empty');
  await u.sees('What do you want?');
  await esc();
  check(!(await open()) && await b.js('window.asked') === 0, 'an untouched form should close at once');
  await u.click('Start empty');
  await u.fill('Name', 'My long idea');
  for (const n of [1, 2, 3]) { await esc(); check(await open() && await b.js('window.asked') === n, `Escape number ${n}: open ${await open()}, asked ${await b.js('window.asked')}`); }
  await b.js('window.answer=true');
  await esc();
  check(!(await open()) && (await b.all('goals')).length === 0, 'the form should close and save nothing');
});
await step('political humour: made from a ready beginning, with its own new source', async () => {
  await u.click('Political humour');
  await u.sees('Where do the stories come from?');
  await sleep(300);
  await b.shot('goal-form', false);
  await u.click('Only the sources I choose');
  check(await b.js(`[...document.querySelectorAll('dialog[open] button')].find(e=>e.innerText==='Start this goal').disabled`), 'can start without a source');
  await u.click('Add a new source');
  await u.fill('Paste a link', 'https://feed-politics.example.com/rss.xml');
  await u.click('Check link');
  await u.sees('Parliament session starts', 30_000);
  await u.click('Add this source');
  await u.sees('Every good new story');
  await b.until(`document.querySelectorAll('dialog[open] [aria-label=Sources] input:checked').length===1`, 5000, 'the new source to be chosen');
  await u.click('Use these sources only for goals');
  await u.fill('Post to', 'c_profile');
  await u.click('Also keep the normal trending posts there');
});
await step('“Try it” reads the new source and shows a joke, and saves nothing', async () => {
  await u.click('Try it');
  await b.until(`document.querySelector('dialog[open]').innerText.includes('nobody could interrupt anybody')`, 60_000, 'the sample');
  await b.js(`document.querySelector('dialog[open] article').scrollIntoView()`);
  await sleep(200);
  await b.shot('goal-sample', false);
  check(!(await b.all('posts')).length && !(await b.all('goals')).length, 'the sample was saved');
});
await step('the goal posts by itself to its channel, and only there', async () => {
  await u.click('Start this goal');
  await u.sees('“Political humour” is on');
  const g = await goalOf('Political humour');
  check(g.kind === 'funny' && g.scope === 'some' && g.sourceIds.length === 1 && g.style.sensitive.politics === 'post', JSON.stringify(g));
  check((await b.all('channels')).find((c) => c.id === 'c_profile').normalOff === true, 'normal posts still on');
  check((await b.all('sources')).find((s) => s.id === g.sourceIds[0]).goalOnly === true, 'source not kept for goals');
  await soon('Political humour');
  const p = await wait('a political joke', async () => (await postsOf('Political humour'))[0]);
  check(p.channelId === 'c_profile' && p.emotion === 'humour' && p.checks.every((c) => c.ok), JSON.stringify(p));
  await b.put('posts', [{ ...p, dueAt: Date.now() }]);
  await reach(b, p.id, 'published');
  check(state.posts.length === 1 && state.posts[0].place === 'profile' && state.posts[0].text.includes('microphones'), JSON.stringify(state.posts));
});
await step('its private source stays out of Trends and of normal posts', async () => {
  await u.go('trends');
  await b.until(`document.querySelectorAll('main [aria-expanded]').length>3`, 10_000, 'topics');
  check(!(await b.js(`document.body.innerText`)).includes('arliament'), 'the political story is in Trends');
  const all = await b.all('topics');
  check(all.find((t) => /arliament/.test(t.label))?.hidden === true, 'not hidden');
});
await step('one source, every new story, straight to the group', async () => {
  await u.go('goals');
  await u.click('New goal');
  await u.click('Funny posts from one source');
  await u.sees('Where do the stories come from?');
  await u.click('feed-politics.example.com');
  await u.click('Jokes about politics');
  await u.fill('Post to', 'c_group');
  await u.sees('A post soon after a good new story appears');
  await b.shot('goal-form-source', false);
  await u.click('Start this goal');
  await u.sees('“Funny posts” is on');
  // The first story goes to the group too: another channel, another reader.
  const first = await wait('the first story', async () => (await postsOf('Funny posts'))[0]);
  check(first.channelId === 'c_group', 'wrong channel');
  await b.put('posts', [{ ...(await b.all('posts')).find((p) => p.id === first.id), dueAt: Date.now() }]);
  await reach(b, first.id, 'published');
  // Later the source publishes something new.
  state.politics = 2;
  const g = await goalOf('Funny posts');
  await b.put('goals', [{ ...g, gapMin: 0, nextSlotAt: 0 }]);
  await b.put('posts', (await postsOf('Funny posts')).map((p) => ({ ...p, publishedAt: p.publishedAt - 3600e3, dueAt: p.dueAt - 3600e3 })));
  await b.js(`new Promise(ok=>{const q=indexedDB.open('autopost');q.onsuccess=()=>{const t=q.result.transaction('sources','readwrite');const s=t.objectStore('sources');s.get('${g.sourceIds[0]}').onsuccess=e=>s.put({...e.target.result,nextAt:0});t.oncomplete=()=>{q.result.close();ok(1)}}})`);
  const p = await wait('the new story', async () => (await postsOf('Funny posts')).find((x) => x.text.includes('alarm clock')));
  await reach(b, p.id, 'published');
  const group = state.posts.filter((x) => x.place === 'group');
  check(group.length === 2 && group[1].text.includes('alarm clock'), `group has ${group.length}`);
});
} else {
  // The two goals that part “a” makes by hand, with their source and one post each.
  const now = Date.now();
  const src = (await b.all('sources'))[0];
  await b.put('sources', [{ ...src, id: 's_pol', kind: 'rss', url: 'https://feed-politics.example.com/rss.xml', name: 'feed-politics.example.com', goalOnly: true, nextAt: 0, lastReadAt: 0 }]);
  const st = (await b.store('settings')).style;
  const g = { id: 'g_pol', name: 'Political humour', enabled: true, idea: 'Light jokes.', kind: 'funny', scope: 'some', sourceIds: ['s_pol'], pick: 'trending', categories: ['politics'], style: { ...st, sensitive: { ...st.sensitive, politics: 'post' } }, channelId: 'c_profile', review: false, everyMin: 0, postsPerDay: 2, when: 'ai', times: ['09:00'], from: '00:00', to: '00:00', days: [0, 1, 2, 3, 4, 5, 6], gapMin: 0, gapMax: 0, minScore: 0, nextSlotAt: now + 9e6, createdAt: now - 2 };
  await b.put('goals', [g, { ...g, id: 'g_fun', name: 'Funny posts', pick: 'new', channelId: 'c_group', categories: [], createdAt: now - 1 }]);
  const post = { id: 'p_1', channelId: 'c_group', goalId: 'g_fun', goalName: 'Funny posts', kind: 'funny', topicId: 't_x', topicLabel: 'Late trains', category: 'daily life', state: 'published', text: 'The train was late again and the platform cat has become the station master.', angle: 'question', emotion: 'humour', reason: 'Everybody waits.', score: 40, signals: null, facts: [], checks: [], provider: 'AI', dueAt: now - 36e5, createdAt: now - 36e5, writtenAt: now, submittedAt: now, publishedAt: now - 36e5, link: '', externalId: '', message: '', verifyCount: 9, verifyAt: 0, manual: false, breaking: false, resultStep: 4, resultAt: 0, results: [], ratio: null };
  await b.put('posts', [post, { ...post, id: 'p_2', channelId: 'c_profile', goalId: 'g_pol', goalName: 'Political humour', topicId: 't_y' }]);
  await b.call('readNow', { id: 's_pol' });
  await b.call('rescore');
  await b.js('location.reload()');
  await sleep(1000);
await step('a prediction clearly says that it is a guess', async () => {
  await u.go('goals');
  await u.click('New goal');
  await u.click('Predictions');
  await u.fill('Post to', 'c_page');
  await u.click('Advanced');
  await u.click('Ask me before each post');
  await u.click('Start this goal');
  await u.sees('“Predictions” is on');
  await u.go('home'); await u.go('goals');
  await b.js(`[...document.querySelectorAll('section[aria-label=Predictions] button')].find(e=>e.innerText==='Write a post now').click()`);
  await u.sees('Clear guess', 60_000);
  await u.sees('goal: Predictions');
  await b.shot('goal-prediction', false);
  const p = (await postsOf('Predictions')).find((x) => x.manual); // The goal may have written one by itself too.
  check(p.state === 'waiting_review' && p.kind === 'prediction', `state ${p.state}`);
  check(!state.posts.some((x) => x.place === 'page'), 'went out without approval');
  await u.click('Approve', 'button');
  await reach(b, p.id, 'published');
  await u.click('Close');
});
await step('normal posts go on beside the goals, without repeating a story', async () => {
  const c = (await b.all('channels')).find((x) => x.id === 'c_page');
  await b.put('channels', [{ ...c, nextSlotAt: Date.now() + 1000 }]);
  const p = await wait('a normal post', async () => (await b.all('posts')).find((x) => x.channelId === 'c_page' && !x.goalId));
  const mine = (await b.all('posts')).filter((x) => x.channelId === 'c_page' && !['dropped', 'expired'].includes(x.state));
  check(new Set(mine.map((x) => x.topicId)).size === mine.length, 'one story twice');
  check(!/arliament|inistry/.test(p.topicLabel), 'used the private source');
});
await step('the screens show what belongs to which goal', async () => {
  await u.go('goals'); await sleep(500); await b.shot('goals');
  await u.go('posts'); await u.click('Published', '[role=tab]'); await u.sees('Funny posts'); await sleep(200); await b.shot('goals-posts');
  await u.go('channels'); await u.sees('Goals posting here'); await b.shot('goals-channels');
  await u.go('sources'); await u.sees('only for goals');
  await u.go('home'); await sleep(400); await b.shot('goals-home');
  await u.go('trends'); await u.click('Post this'); await u.sees('A normal post'); await b.shot('goals-write', false); await u.click('Cancel');
  check(!b.errors.length, b.errors.join('; '));
});
await step('change, turn off and delete', async () => {
  await u.go('goals');
  await b.js(`[...document.querySelectorAll('section[aria-label="Funny posts"] button')].find(e=>e.innerText==='Change').click()`);
  await u.fill('Name', 'Tea stall jokes');
  await u.fill('Most posts a day', '3');
  await u.click('Save');
  await u.sees('Tea stall jokes');
  check((await goalOf('Tea stall jokes')).postsPerDay === 3, 'not saved');
  await u.click('Run Tea stall jokes', '[role=switch]');
  await u.sees('is off');
  check((await goalOf('Tea stall jokes')).enabled === false, 'still on');
  await u.click('Delete Tea stall jokes');
  await u.click('Delete');
  await sleep(400);
  check(!(await goalOf('Tea stall jokes')), 'still there');
});
await step('a goal that lost its source says so', async () => {
  const g = await goalOf('Political humour');
  await u.go('sources');
  await u.click('Settings of feed-politics.example.com');
  await u.click('Delete'); await u.click('Delete');
  await u.go('goals');
  await u.sees('Its sources are off or deleted');
  check((await b.all('goals')).find((x) => x.id === g.id).scope === 'some', 'turned into all sources');
  // Home shows one thing at a time, and a post to approve comes first.
  await b.put('posts', (await b.all('posts')).filter((p) => p.state === 'waiting_review').map((p) => ({ ...p, state: 'expired' })));
  await b.js('location.reload()'); await sleep(900);
  await u.go('home'); await u.sees('cannot post');
});
await step('works on a phone-sized screen and in the dark theme', async () => {
  await b.size(390, 844, true);
  await b.setStore('settings', { theme: 'dark' });
  await u.go('goals'); await sleep(400);
  check(await b.js('document.documentElement.scrollWidth<=innerWidth'), 'the page is wider than the screen');
  await b.shot('goals-phone');
  await u.click('Change'); await sleep(400);
  check(await b.js(`(()=>{const d=document.querySelector('dialog[open]');return d.scrollWidth<=d.clientWidth+1})()`), 'the form is wider than the screen');
  await b.shot('goal-form-phone', false);
  check(!b.errors.length, b.errors.join('; '));
});
}
done();
await b.close();
sites.close();
