// Real news and, when a bridge address is given, a real AI. Reads only; nothing is published.
// node tests/e2e/live.mjs [http://127.0.0.1:PORT/v1] [public Facebook page]
import { check, done, launch, limit, QUICK, step, suite, user } from './lib.mjs';
suite('live');
const [ai, fb] = process.argv.slice(2);
const b = await launch(0, { real: true });
step.page = b;
limit(560, () => b.close());
const u = user(b);
await step('real Bangladesh pack is read', async () => {
  await u.click('I understand, begin');
  await b.setStore('settings', { setupStep: 3, reading: { ...QUICK, settleSec: [4, 6], scrollSec: [2, 4] }, ...(ai && { ai: { order: ['openai_compat'], api: { openai_compat: { key: 'x', model: 'claude', baseUrl: ai } }, callsPerDay: 0, tokensPerDay: 0 } }) });
  await u.click('Add pack');
  await u.sees('Added (9)');
  const n = await b.call('gather');
  const src = await b.all('sources');
  console.log(src.map((s) => `       ${s.name}: ${s.lastFound} ${s.message}`).join('\n'));
  const topics = (await b.all('topics')).sort((x, y) => y.score - x.score);
  console.log(`       ${n} topics\n${topics.slice(0, 12).map((t) => `       ${t.score} ${t.stage} ${t.voices} voices, ${t.itemIds.length} items [${t.flags}] ${t.label}`).join('\n')}`);
  check(src.filter((s) => s.lastFound > 0).length >= 3, 'too few sources answered');
});
if (fb) await step(`public page ${fb}`, async () => {
  const r = await b.call('previewSource', { source: { kind: 'facebook', place: 'page', url: fb, name: 'x' } }).catch((e) => ({ name: e.message.split('\n')[0], items: [] }));
  console.log(`       “${r.name}”: ${r.items.map((i) => `${JSON.stringify(i.engagement)} ${new Date(i.publishedAt).toISOString()} ${i.text.slice(0, 70)}`).join('\n       ')}`);
  const t = (await b.list()).find((x) => x.url.includes('facebook.com'));
  if (t) { const { connect } = await import('./lib.mjs'); const c = await connect(t.webSocketDebuggerUrl); const { result } = await c.cdp('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync('test-output/live-facebook.png', Buffer.from(result.data, 'base64')); console.log('      ', t.url, await c.js(`JSON.stringify({articles:document.querySelectorAll('[role=article]').length,pass:document.querySelectorAll('input[type=password]').length,relay:(()=>{try{return require('CometRelayEnvironment').getStore().getSource().getRecordIDs().length}catch(e){return String(e)}})()})`)); c.close(); }
  await b.setStore('state', { stopUntil: 0, stopReason: '' });
});
if (ai && !process.env.GOALS) await step('real AI chooses and writes three posts', async () => {
  const l = await b.call('sample', { count: 3 });
  for (const p of l) console.log(`\n--- ${p.topicLabel} | ${p.category} | ${p.angle}, ${p.emotion} | ${p.reason}\n${p.text}\n    ${p.checks.map((c) => `${c.ok ? 'ok' : 'FAIL'} ${c.name}${c.ok ? '' : `: ${c.note}`}`).join('; ')}\n    facts: ${p.facts.map((f) => `[${f.source}] ${f.text.slice(0, 110)}`).join(' | ').slice(0, 700)}`);
  console.log((await b.all('aiCalls')).map((c) => `       ${c.task}: ${c.tokens} tokens, ${Math.round(c.ms / 1000)}s ${c.error}`).join('\n'));
}).catch(() => undefined);
if (ai) await step('real AI writes for three goals', async () => {
  const st = { ...(await b.store('settings')).style, language: 'Bangla', topics: [] };
  const g = { id: 'g_live', name: 'Political humour', enabled: true, idea: 'Light political humour that makes people of every side smile. Joke about decisions and events, never about a person’s looks, family or faith.', kind: 'funny', scope: 'all', sourceIds: [], pick: 'trending', categories: ['politics'], style: { ...st, minWords: 15, maxWords: 50, voice: 'Witty, light and friendly, like the funniest person at the tea stall.', sensitive: { ...st.sensitive, politics: 'post' } }, channelId: '', review: false, everyMin: 0, postsPerDay: 2, when: 'ai', times: ['09:00'], from: '00:00', to: '00:00', days: [0, 1, 2, 3, 4, 5, 6], gapMin: 0, gapMax: 0, minScore: 0, nextSlotAt: 0, createdAt: Date.now() };
  const one = (await b.all('sources')).find((s) => s.lastFound > 5 && s.kind === 'rss');
  const goals = [g, { ...g, name: 'Predictions', kind: 'prediction', categories: [], idea: 'A bold but friendly guess about what happens next.', style: { ...st, minWords: 25, maxWords: 70 } }, { ...g, name: `Funny posts from ${one?.name}`, scope: 'some', sourceIds: [one?.id], pick: 'new', categories: [], idea: 'A short joke about the new story that anybody can understand.' }];
  for (const goal of goals) {
    const l = await b.call('sample', { count: 1, goal }).catch((e) => { console.log(`\n=== ${goal.name}: ${e.message.split('\n')[0]}`); return []; });
    for (const p of l) console.log(`\n=== ${goal.name} | ${p.topicLabel} | ${p.category} | ${p.reason}\n${p.text}\n    ${p.checks.map((c) => `${c.ok ? 'ok' : 'FAIL'} ${c.name}${c.ok ? '' : `: ${c.note}`}`).join('; ')}\n    facts: ${p.facts.map((f) => `[${f.source}] ${f.text.slice(0, 110)}`).join(' | ').slice(0, 600)}`);
  }
}).catch(() => undefined);
await b.close(); done(); process.exit();
