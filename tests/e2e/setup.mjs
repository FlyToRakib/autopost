// A new user: install, setup, and the first post that goes out by itself.
import { check, done, launch, limit, QUICK, step, suite, user } from './lib.mjs';
import { PAGE, startSites } from './sites.mjs';

suite('setup');
const sites = await startSites();
const { state } = sites;
const b = await launch(sites.port);
step.page = b;
limit(150, () => b.close());
const u = user(b);

await step('install opens setup', async () => { await u.sees('Welcome to Autopost'); await b.shot('setup-1-welcome'); await u.click('I understand, begin'); });
await step('AI: signed out is explained, then connects', async () => {
  await u.sees('Choose your AI');
  state.ai = 'signedout';
  await u.click('Connect');
  await u.click('Connect and test');
  await b.until(`!!document.querySelector('[role=alert]')`, 60_000, 'a sign-in message');
  check(/sign in to chatgpt/i.test(await b.js(`document.querySelector('[role=alert]').innerText`)), `unclear message: ${await b.js(`document.querySelector('[role=alert]').innerText`)}`);
  state.ai = 'normal';
  await u.click('Connect and test');
  await b.until(`document.body.innerText.includes('Main')`, 60_000, 'ChatGPT as main AI');
  await b.shot('setup-2-ai');
  await u.click('Continue');
});
await step('Facebook: signed out is explained, then found', async () => {
  await b.setStore('settings', { reading: QUICK });
  state.fb = 'login';
  await u.click('Check sign-in');
  await b.until(`!!document.querySelector('[role=alert]')`, 40_000, 'a sign-in message');
  state.fb = 'normal';
  // Exactly what a person does: sign in, come back, check again.
  await u.click('Check sign-in');
  await u.sees('Signed in as Test Person', 40_000);
  await b.shot('setup-3-facebook');
  await u.click('Continue');
});
await step('sources: a pack and a Facebook page', async () => {
  await u.click('Add pack');
  await u.sees('Added (9)');
  await u.fill('Paste a link', 'https://www.facebook.com/marketplace');
  await u.click('Check link');
  await u.sees('Use the link of a Facebook Page');
  await u.fill('Paste a link', 'https://www.facebook.com/source1?ref=abc');
  await u.click('Check link');
  await u.click('Add this source', 'button').catch(async () => { await b.until(`document.body.innerText.includes('Add this source')`, 40_000); await u.click('Add this source'); });
  await u.sees('Added (10)');
  await b.shot('setup-4-sources');
  await u.click('Continue');
});
await step('channel: a Facebook Page', async () => {
  await u.fill('Link', `https://www.facebook.com${PAGE.path}`);
  await b.shot('setup-5-channel');
  await u.click('Check and add');
  await b.until(`document.body.innerText.includes(${JSON.stringify(PAGE.name)})`, 40_000);
  const [c] = await b.all('channels');
  check(c.targetId === PAGE.id, `Page ID ${c.targetId}`);
  await u.click('Continue');
});
await step('style', async () => { await u.fill('Language of posts', 'English'); await u.fill('Posts per day', '100'); await u.sees('About one post every 9 minutes'); await b.shot('setup-6-style'); await u.click('Continue'); });
await step('preview writes three real samples and publishes nothing', async () => {
  await u.click('Write 3 samples');
  await b.until(`document.querySelectorAll('article').length===3`, 60_000, 'three samples');
  await b.shot('setup-7-preview');
  check(state.clicks === 0, 'something was published');
  await u.click('Continue');
});
await step('start on Autopilot', async () => { await u.click('Practise for the first 24 hours'); await b.shot('setup-8-start'); await u.click('Start Autopost'); await u.sees('Running'); });
await step('the first post goes out by itself and is confirmed', async () => {
  const [c] = await b.all('channels');
  await b.put('channels', [{ ...c, from: '00:00', to: '00:00', nextSlotAt: Date.now() + 1000 }]);
  await b.call('tick');
  // By day the engine has already planned the first post for some minutes from now: bring it forward.
  await b.until(`new Promise(ok=>{const q=indexedDB.open('autopost');q.onsuccess=()=>{let n=0;const t=q.result.transaction('posts','readwrite');const s=t.objectStore('posts');s.getAll().onsuccess=e=>{for(const p of e.target.result){n++;if(p.state==='scheduled')s.put({...p,dueAt:Date.now()})}};t.oncomplete=()=>{q.result.close();ok(n>0)}}})`, 40_000, 'the first post to be written');
  await b.call('tick');
  await b.until(`document.body.innerText.includes('Published')`, 75_000, 'a published post on Home');
  check(state.clicks === 1 && state.posts.filter((p) => p.place === 'page').length === 1, `clicks ${state.clicks}`);
  const p = (await b.all('posts')).find((x) => x.state === 'published');
  check(p.link.includes(state.posts[0].id), 'the link of the post is missing');
  await b.shot('home');
});
await b.close();
sites.close();
done();
process.exit();
