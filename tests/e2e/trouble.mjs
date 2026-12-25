// What goes wrong in real life: crashes, warnings, sign-outs, wrong pages, bad AI answers.
import { check, done, launch, limit, reach, seed, sleep, step, suite, user } from './lib.mjs';
import { startSites } from './sites.mjs';

const part = process.argv[2] ?? 'a';
suite(`trouble-${part}`);
const sites = await startSites();
const { state } = sites;
let b = await launch(sites.port);
step.page = b;
limit(part === 'c' ? 240 : 170, () => b.close());
let u = user(b);
await seed(b, { sources: 2 });
await b.call('gather');
const post = (id) => b.all('posts').then((l) => l.find((p) => p.id === id));
const on = async (id) => { const c = (await b.all('channels')).find((x) => x.id === id); await b.put('channels', [{ ...c, enabled: true, health: 'ok', failures: 0, message: '' }]); };

if (part === 'a') {
  await step('Chrome is killed right after the click: found later, never sent twice', async () => {
    state.fb = 'hang';
    const p = await b.call('postNow', { channelId: 'c_page' });
    for (let i = 0; i < 60 && !state.clicks; i++) await sleep(300);
    check((await post(p.id)).state === 'submitting', 'state was not saved before the click');
    const { profile } = b;
    await sleep(700);
    await b.close('crash');
    state.fb = 'normal';
    b = await launch(sites.port, { keep: profile }); step.page = b; u = user(b);
    await reach(b, p.id, 'published');
    check(state.clicks === 1, `${state.clicks} clicks`);
  });
  await step('Facebook does not confirm: checked, not repeated', async () => {
    const n = state.clicks;
    state.fb = 'noconfirm';
    const p = await b.call('postNow', { channelId: 'c_group' });
    for (let i = 0; i < 40 && state.clicks === n; i++) await sleep(300);
    await reach(b, p.id, 'published', 70_000);
    check(state.clicks === n + 1, 'clicked again');
    state.fb = 'normal';
  });
  await step('Business Suite opens another Page: nothing is posted', async () => {
    const n = state.clicks;
    state.suiteAsset = '999';
    const p = await b.call('postNow', { channelId: 'c_page' });
    await reach(b, p.id, 'needs_attention');
    check(state.clicks === n, 'it posted to the wrong Page');
    check((await b.all('channels')).find((c) => c.id === 'c_page').enabled === false, 'the channel stayed on');
    state.suiteAsset = '';
    await u.go('home'); await b.js('location.reload()'); await sleep(900);
    await u.sees('is turned off');
    await b.shot('attention', false);
    await on('c_page');
  });
  await step('work window closed before the click: tried again, posted once', async () => {
    const n = state.clicks;
    const p = await b.call('postNow', { channelId: 'c_profile' });
    let closed = false;
    for (let i = 0; i < 60 && !closed; i++) {
      const id = (await b.js(`chrome.storage.session.get('work').then(r=>r.work?.windowId??null)`));
      if (id && state.visits.at(-1)?.path === '/profile.php' && state.clicks === n) { await b.js(`chrome.windows.remove(${id}).then(()=>1,()=>0)`); closed = true; } else await sleep(100);
    }
    let q;
    for (let i = 0; i < 60; i++) { q = await post(p.id); if (q.verifyCount === 1 && q.state === 'scheduled') break; await sleep(300); }
    check(q.dueAt > Date.now() + 60e3, `no pause before the next try: ${q.state} ${q.message}`);
    await b.put('posts', [{ ...q, dueAt: Date.now() }]);
    await reach(b, p.id, 'published');
    check(state.clicks === n + 1, `${state.clicks - n} clicks`);
  });
  await step('no Post button: text is taken out, nothing is posted', async () => {
    const n = state.clicks;
    state.fb = 'nobutton';
    const p = await b.call('postNow', { channelId: 'c_page' });
    check(/button/.test((await reach(b, p.id, 'needs_attention', 60_000)).message), 'unclear message');
    check(state.clicks === n, 'clicked');
  });
} else if (part === 'c') {
  /** A post that waits in the queue, changed as the test needs. */
  const queued = async (change) => {
    await b.setStore('settings', { paused: true });
    const p = await b.call('postNow', { channelId: 'c_profile' });
    const q = { ...(await post(p.id)), ...change };
    await b.put('posts', [q]);
    return q;
  };
  await step('words like “temporarily blocked” in a post are not read as a warning', async () => {
    const n = state.clicks;
    const p = await queued({ text: 'The main road is temporarily blocked. The bridge plan is pending review.\n\nPeople ask for new community standards on safety. How do you get home today?' });
    await b.setStore('settings', { paused: false });
    await reach(b, p.id, 'published');
    check(state.clicks === n + 1 && !(await b.store('state')).stopUntil, 'Facebook work was stopped');
  });
  await step('switching to Review holds posts that are already queued', async () => {
    const n = state.clicks;
    const p = await queued({ manual: false });
    await b.setStore('settings', { paused: false, mode: 'review' });
    await reach(b, p.id, 'waiting_review');
    await b.call('tick'); await sleep(1500);
    check(state.clicks === n, 'posted without approval');
    await b.js('location.reload()'); await sleep(900); await u.go('posts'); await u.click('Approve');
    await reach(b, p.id, 'published');
    check(state.clicks === n + 1, 'not posted after approval');
    await b.setStore('settings', { mode: 'autopilot' });
  });
  await step('a channel turned off while the text is being typed does not post', async () => {
    const n = state.clicks;
    const p = await queued({ manual: false });
    const seen = state.visits.length;
    await b.setStore('settings', { paused: false });
    await b.call('tick');
    for (let i = 0; i < 60 && state.visits.length === seen; i++) await sleep(100);
    const c = (await b.all('channels')).find((x) => x.id === 'c_profile');
    await b.put('channels', [{ ...c, enabled: false }]);
    await reach(b, p.id, 'expired');
    check(state.clicks === n, 'posted to a channel that is off');
    await on('c_profile');
  });
  await step('a post does not go out while its text is being edited', async () => {
    const n = state.clicks;
    const p = await queued({});
    await b.js('location.reload()'); await sleep(900); await u.go('posts');
    await u.click(p.topicLabel).catch(async () => b.js(`document.querySelector('.card button').click()`));
    await u.click('Edit'); await sleep(400);
    await b.setStore('settings', { paused: false });
    for (let i = 0; i < 4; i++) { await b.call('tick'); await sleep(600); }
    check(state.clicks === n && (await post(p.id)).state === 'scheduled', 'sent during the edit');
    await u.fill('Post text', `${p.text} Tell us.`); await u.click('Save text'); await u.sees('Edited by you');
    await reach(b, p.id, 'published');
    check(/Tell us\.$/.test(state.posts.at(-1).text), 'old text was posted');
  });
  await step('a page that never loads does not block the rest', async () => {
    const read = (url) => b.call('previewSource', { source: { kind: 'facebook', place: 'page', url, name: 'x' } });
    // Longer than one test command may take, so the answer is picked up later.
    await b.js(`window.__stuck = ''; chrome.runtime.sendMessage({ action: 'previewSource', input: { source: { kind: 'facebook', place: 'page', url: 'https://www.facebook.com/stuck', name: 'x' } } }).then((r) => { window.__stuck = r.ok ? 'no error' : r.error; }); 1`);
    let said = '';
    for (let i = 0; i < 110 && !said; i++) { await sleep(1000); said = await b.js('window.__stuck'); }
    check(/in time/i.test(said), said || 'still waiting');
    check((await read('https://www.facebook.com/source1')).items.length > 0, 'reading is still blocked');
  });
} else {
  await step('reading works when Facebook hides its own data', async () => {
    state.relay = false;
    const r = await b.call('previewSource', { source: { kind: 'facebook', place: 'page', url: 'https://www.facebook.com/source1', name: 'x' } });
    check(r.items.length >= 4 && r.items[0].engagement.likes > 0 && r.items[0].engagement.comments > 0, JSON.stringify(r.items[0]));
    state.relay = true;
  });
  await step('“slow down” stops all Facebook work and says until when', async () => {
    state.fb = 'slow';
    await b.call('previewSource', { source: { kind: 'facebook', place: 'page', url: 'https://www.facebook.com/source1', name: 'x' } }).then(() => check(false, 'no error'), () => undefined);
    const st = await b.store('state');
    check(Math.round((st.stopUntil - Date.now()) / 3600e3) === 6, 'not 6 hours');
    const n = state.visits.length;
    const p = await b.call('postNow', { channelId: 'c_page' });
    for (let i = 0; i < 4; i++) { await b.call('tick'); await sleep(700); }
    check(state.visits.length === n && (await post(p.id)).state === 'scheduled', 'Facebook was opened again');
    await b.js('location.reload()'); await sleep(900); await u.sees('It continues by itself at');
    state.fb = 'normal';
    await b.setStore('state', { stopUntil: 0, stopReason: '' });
    await reach(b, p.id, 'published');
  });
  await step('security check waits for the user, then Continue works', async () => {
    state.fb = 'check';
    await b.call('checkFacebook').catch(() => undefined);
    check((await b.store('state')).stopUntil === -1, 'did not stop');
    await b.js('location.reload()'); await sleep(900);
    await u.sees('security check');
    state.fb = 'normal';
    await u.click('Continue');
    await sleep(500);
    check((await b.store('state')).stopUntil === 0, 'did not continue');
  });
  await step('main AI signed out: the backup writes', async () => {
    const s = await b.store('settings');
    state.ai = 'signedout';
    await b.setStore('settings', { ai: { ...s.ai, order: ['chatgpt', 'openai_compat'] } });
    const p = await b.call('postNow', { channelId: 'c_profile' });
    check(p.provider === 'OpenAI or compatible', p.provider);
    await b.js('location.reload()'); await sleep(900);
    await u.sees('Posts are using OpenAI or compatible');
    await b.setStore('settings', { ai: s.ai });
    await b.setStore('state', { aiRest: {} });
    state.ai = 'normal';
    await reach(b, p.id, 'published');
  });
  await step('AI that invents a number is stopped by the checks', async () => {
    const s = await b.store('settings');
    await b.setStore('settings', { ai: { ...s.ai, order: ['chatgpt'] } });
    state.ai = 'lie';
    const n = state.clicks;
    const p = await b.call('postNow', { channelId: 'c_group' });
    check(p.state === 'dropped' && /987654/.test(p.message), `${p.state}: ${p.message}`);
    check(state.clicks === n, 'posted');
    state.ai = 'refuse';
    await b.call('postNow', { channelId: 'c_group' }).then(() => check(false, 'no error'), (e) => check(/refused/i.test(e.message), e.message));
    state.ai = 'normal';
    await b.setStore('settings', { ai: s.ai });
  });
  await step('pause stops a waiting post; skip removes it', async () => {
    await b.setStore('settings', { paused: true });
    const n = state.clicks;
    const p = await b.call('postNow', { channelId: 'c_group' });
    for (let i = 0; i < 3; i++) { await b.call('tick'); await sleep(500); }
    check(state.clicks === n && (await post(p.id)).state === 'scheduled', 'posted while paused');
    await u.go('posts'); await b.js('location.reload()'); await sleep(900);
    await u.click('Skip');
    await sleep(400);
    check((await post(p.id)).state === 'expired', 'not skipped');
  });
}
await b.close(); sites.close(); done(); process.exit();
