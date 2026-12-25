import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem: Record<string, Record<string, unknown>> = { local: {}, session: {} };
const area = (n: string) => ({ get: async (k: string) => structuredClone(k in mem[n] ? { [k]: mem[n][k] } : {}), set: async (o: object) => { Object.assign(mem[n], structuredClone(o)); }, remove: async (k: string) => { delete mem[n][k]; } });
vi.stubGlobal('chrome', {
  storage: { local: area('local'), session: area('session') }, notifications: { create: vi.fn(async () => '') }, runtime: { id: 'x', getURL: (p: string) => p, getPlatformInfo: async () => ({}) },
  windows: { get: async () => { throw 0; }, remove: async () => undefined }, permissions: { contains: async () => false }, alarms: { create: async () => undefined }, idle: { queryState: async () => 'active' }, tabs: {},
});
const answers: (string | ((prompt: string) => string | Promise<string>))[] = [];
const prompts: string[] = [];
vi.mock('@/ai/providers/openai-compat', async (real) => ({ ...(await real<object>()), openAiCompatGenerate: vi.fn(async (...a: unknown[]) => { const p = JSON.stringify(a); prompts.push(p); const x = answers.shift(); if (!x) throw new Error('no answer'); return typeof x === 'string' ? x : x(p); }) }));

const { db, deleteChannel, deleteGoal, deleteSource } = await import('@/lib/db');
const { saveSettings, DEFAULT_STYLE } = await import('@/lib/settings');
const { newChannel } = await import('@/lib/channels');
const { newSource } = await import('@/lib/sources');
const { store, rescore, turn } = await import('@/lib/reader');
const { candidates, namedCandidates } = await import('@/lib/brain');
const { prepare, tick } = await import('@/lib/engine');
const { handlers } = await import('@/lib/actions');
const { jobOf, jobsFrom, matches, newGoal, paced, passedBy, plannedToday, saveGoal, unfit } = await import('@/lib/goals');
const { guard } = await import('@/lib/guard');
const { nextSlot } = await import('@/lib/pace');
const { learnt, saveResult } = await import('@/lib/learn');
const { exportAll, importAll } = await import('@/lib/backup');
const { tokensOf } = await import('@/lib/text');
const { AiError } = await import('@/ai/errors');
type Goal = import('@/lib/types').Goal;
type Post = import('@/lib/types').Post;

const H = 3_600_000;
const J = (o: object) => JSON.stringify(o);
const style = { ...DEFAULT_STYLE, language: 'English' };
const channel = (id = 'c1') => ({ ...newChannel('webhook', { name: `Channel ${id}`, url: 'https://hook.example/', targetId: '', secret: '' }), id, minScore: 0, from: '00:00', to: '00:00', slowStartDays: 0, breaking: false, busyFrom: '', busyTo: '' });
const goal = (p: Partial<Goal> = {}) => newGoal({ id: 'g1', name: 'My goal', channelId: 'c1', style, minScore: 0, from: '00:00', to: '00:00', ...p });
const BUS = 'Bus fare in Dhaka rises from 25 to 30 taka from Sunday';
const FUNNY = 'Bus fare is now 30 taka instead of 25. My wallet asked for a seat belt, because this ride is getting wild every single month. Soon the passenger will walk and send the money by bus. Who else is already training for the walking season?';
const GUESS = 'Bus fare has gone from 25 to 30 taka. I think many people will start sharing rides, and maybe 7 of 10 friends will look for an old bicycle. That is only my guess from watching how families count every coin at home. What do you predict will happen on your street?';

async function put(source: string, title: string, o: { id?: string; hours?: number; extra?: object } = {}) {
  if (!(await db.sources.get(source))) await db.sources.put({ ...newSource({ kind: 'rss', url: `https://${source}.example/rss`, place: null, name: source }), id: source, ...o.extra });
  await store((await db.sources.get(source))!, [{ externalId: o.id ?? title, url: `https://${source}.example/${encodeURIComponent(o.id ?? title)}`, title, text: '', author: '', publishedAt: Date.now() - (o.hours ?? 1) * H, images: [], engagement: {} }]);
  await rescore();
}
const topic = async (part: string) => (await db.topics.toArray()).find((t) => t.label.includes(part))!;
const pick = (id: string) => J({ picks: [{ topic_id: id, angle: 'question', emotion: 'hope', reason: 'Fits.' }], wait_reason: '' });
const text = (t: string) => J({ versions: [{ text: t, calc: [] }], best: 1 });
const OK = J({ ok: true, problem: '' });
const labelled = (id: string, category = 'daily life', flags: string[] = []) => db.topics.update(id, { labelled: true, category, flags });
const about = (f: string, category = '', label = '') => ({ flags: f ? [f] : [], category, label });
const job = async (g: Goal, c = 'c1') => jobOf((await db.channels.get(c))!, g);

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  mem.local = {}; mem.session = {}; answers.length = 0; prompts.length = 0;
  await saveSettings({ setupDone: true, mode: 'autopilot', style, ai: { order: ['openai_compat'], api: { openai_compat: { key: '', model: 'm', baseUrl: 'http://localhost/v1' } }, callsPerDay: 0, tokensPerDay: 0 } });
  await db.channels.put(channel());
});

describe('what a goal reads', () => {
  it('uses only the sources it chose, and helps itself to the others for facts', async () => {
    await put('mine', BUS);
    await put('other', 'Dhaka bus fare increase starts Sunday, passengers angry at 30 taka');
    await put('other', 'Cricket team wins the final against India by five wickets');
    const g = goal({ scope: 'some', sourceIds: ['mine'], pick: 'new' });
    const list = await candidates(await job(g), style, Date.now());
    expect(list.map((k) => k.topic.label)).toEqual([expect.stringContaining('us fare')]);
    expect(list[0].voices).toBe(2);
    expect(list[0].facts[0].source).toBe('mine');
    expect(await candidates(jobOf(channel(), null), style, Date.now())).toHaveLength(2);
  });
  it('keeps a private source out of normal posts, other goals and the trend', async () => {
    await put('secret', BUS, { extra: { goalOnly: true } });
    expect((await topic('Bus')).hidden).toBe(true);
    expect(await candidates(jobOf(channel(), null), style, Date.now())).toEqual([]);
    expect(await candidates(await job(goal()), style, Date.now())).toEqual([]);
    expect(await candidates(await job(goal({ scope: 'some', sourceIds: ['secret'] })), style, Date.now())).toHaveLength(1);
    // As soon as a normal source reports it too, it is a normal topic, without the words of the private one.
    await put('open', 'Dhaka bus fare increase starts Sunday, passengers angry at 30 taka');
    const [k] = await candidates(jobOf(channel(), null), style, Date.now());
    expect(k.topic.hidden).toBe(false);
    expect(k.facts.map((f) => f.source)).toEqual(['open']);
    expect(k.voices).toBe(1);
  });
  it('“new” takes fresh stories first and leaves out yesterday’s', async () => {
    await put('mine', 'Metro rail will run until midnight from next month', { hours: 5 });
    await put('mine', BUS, { hours: 1 });
    await put('mine', 'Onion price falls by half in the markets this week', { hours: 30 });
    const list = await candidates(await job(goal({ scope: 'some', sourceIds: ['mine'], pick: 'new' })), style, Date.now());
    expect(list.map((k) => k.topic.label.split(' ')[0])).toEqual(['Bus', 'Metro']);
  });
  it('a goal whose sources are all gone does not turn to every source', async () => {
    await put('mine', BUS);
    await put('other', 'Cricket team wins the final against India by five wickets');
    await db.goals.put(goal({ scope: 'some', sourceIds: ['mine'] }));
    await deleteSource('mine');
    const g = (await db.goals.get('g1'))!;
    expect(g).toMatchObject({ scope: 'some', sourceIds: [] });
    expect(await candidates(await job(g), style, Date.now())).toEqual([]);
  });
  it('reads a shared source once, at the shortest time any goal asks for', () => {
    const s = [{ ...newSource({ kind: 'rss', url: 'https://a.example', place: null, name: 'a' }), id: 'a', everyMin: 30 }, { ...newSource({ kind: 'rss', url: 'https://b.example', place: null, name: 'b' }), id: 'b' }];
    const goals = [goal({ scope: 'some', sourceIds: ['a'], everyMin: 15 }), goal({ scope: 'some', sourceIds: ['a'], everyMin: 5 }), goal({ scope: 'some', sourceIds: ['a'], everyMin: 1, enabled: false })];
    expect(paced(s, goals).map((x) => x.everyMin)).toEqual([5, 0]);
    // A goal never makes a source slower: a feed is read every 5 minutes anyway.
    expect(paced([s[1]], [goal({ scope: 'some', sourceIds: ['b'], everyMin: 30 })])[0].everyMin).toBe(5);
    // Facebook keeps its turns and only gets a longest wait.
    const fb = { ...s[0], kind: 'facebook' as const, everyMin: 0, lastReadAt: Date.now() - 20 * 60_000 };
    const [p] = paced([fb], [goal({ scope: 'some', sourceIds: ['a'], everyMin: 15 })]);
    expect(p).toMatchObject({ everyMin: 0, within: 15 });
    expect(turn([{ ...fb, id: 'other', lastReadAt: Date.now() - 60_000 }, p], new Set(), Date.now())!.id).toBe('a');
  });
});

describe('what a goal is about', () => {
  it('is strict about its topics and names unknown ones first', async () => {
    await put('a', BUS);
    await put('a', 'Prime minister opens a new session of parliament today');
    const bus = await topic('Bus');
    const pm = await topic('Prime');
    const g = goal({ categories: ['politics'] });
    expect(matches(g, { ...bus, labelled: false }, tokensOf)).toBeNull();
    answers.push(J({ topics: [{ id: bus.id, label: 'Bus fare rise', category: 'daily life', flags: [], same_as: null }, { id: pm.id, label: 'New parliament session', category: 'politics', flags: ['politics'], same_as: null }] }));
    expect((await namedCandidates(await job(g), style, Date.now())).map((k) => k.topic.id)).toEqual([pm.id]);
    // Known now: no second question to the AI.
    expect((await namedCandidates(await job(g), style, Date.now()))).toHaveLength(1);
    expect(prompts).toHaveLength(1);
  });
  it('asks for names only until it has enough stories to choose from', async () => {
    const politics = ['Parliament opens winter session on Monday', 'Cabinet approves new railway budget', 'Embassy signs trade treaty with Japan', 'Mayor promises cleaner canals by summer', 'Senators argue over fuel tax', 'Minister visits flooded northern villages'];
    for (const t of [...politics, 'Young violinist wins hearts in Rome', 'Best garden flowers for small balconies', 'New camera phone goes on sale']) await put('a', t);
    for (const t of await db.topics.toArray()) if (politics.includes(t.label)) await labelled(t.id, 'politics');
    const list = await namedCandidates(await job(goal({ categories: ['politics'] })), style, Date.now());
    expect(list).toHaveLength(6);
    expect(prompts).toHaveLength(0);
  });
  it('finds its own words too', async () => {
    await put('a', BUS);
    await put('a', 'Cricket team wins the final against India by five wickets');
    for (const t of await db.topics.toArray()) { await labelled(t.id); await db.topics.update(t.id, { english: '' }); }
    const g = goal({ style: { ...style, topics: ['cricket'] } });
    expect((await namedCandidates(await job(g), style, Date.now())).map((k) => k.topic.label)).toEqual([expect.stringContaining('Cricket')]);
  });
  it('finds an English word in Bangla news through the English name', async () => {
    await put('a', 'রোববার থেকে ঢাকায় বাসভাড়া বেড়ে ৩০ টাকা হচ্ছে');
    await put('a', 'ভারতকে পাঁচ উইকেটে হারিয়ে চ্যাম্পিয়ন বাংলাদেশ দল');
    const all = await db.topics.toArray();
    answers.push(J({ topics: all.map((t) => ({ id: t.id, label: t.label.slice(0, 30), category: 'other', flags: [], english: /উইকেট/.test(t.label) ? 'Bangladesh win cricket final' : 'Dhaka bus fare rise', same_as: null })) }));
    const list = await namedCandidates(await job(goal({ style: { ...style, topics: ['Cricket'] } })), style, Date.now());
    expect(list).toHaveLength(1);
    expect(list[0].topic.english).toContain('cricket');
  });
  it('never jokes or guesses about harm, faith or courts, and jokes about politics only when allowed', () => {
    for (const f of ['death', 'crime', 'courts', 'health', 'child', 'suicide', 'religion', 'ethnic']) for (const k of ['funny', 'prediction'] as const) expect(unfit(k, about(f), style)).not.toBe('');
    expect(unfit('normal', about('death'), style)).toBe('');
    expect(unfit('funny', about('politics'), style)).not.toBe('');
    expect(unfit('funny', about('politics'), { ...style, sensitive: { ...style.sensitive, politics: 'post' } })).toBe('');
    expect(unfit('prediction', about('politics'), style)).toBe('');
    // Also when the AI names the area only as the category, and never an election.
    for (const c of ['disaster', 'crime', 'religion', 'health']) expect(unfit('funny', about('', c), style)).not.toBe('');
    expect(unfit('prediction', about('politics', 'politics', 'সংসদ নির্বাচন ফেব্রুয়ারিতে'), style)).not.toBe('');
    expect(unfit('prediction', about('', 'sport', 'Dhaka derby on Friday'), style)).toBe('');
  });
});

describe('writing for a goal', () => {
  it('writes a funny post with a second look and gives the AI the goal', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    const g = goal({ kind: 'funny', idea: 'Make tired office workers smile.' });
    await saveGoal(g);
    answers.push(pick(t.id), text(FUNNY), OK);
    const p = (await prepare(await job(g), Date.now()))!;
    expect(p).toMatchObject({ state: 'scheduled', goalId: 'g1', goalName: 'My goal', kind: 'funny', emotion: 'humour' });
    expect(p.checks.map((c) => c.name)).toContain('Second look');
    expect(prompts[0]).toContain('Make tired office workers smile.');
    expect(prompts[1]).toContain('like a meme in words');
    expect((await db.goals.get('g1'))!.nextSlotAt).toBeGreaterThan(Date.now());
    expect((await db.channels.get('c1'))!.nextSlotAt).toBe(0);
  });
  it('a story that turns out to be about a death is not joked about', async () => {
    await put('a', BUS);
    await put('b', 'Dhaka bus fare increase starts Sunday, passengers angry at 30 taka');
    const t = await topic('us fare');
    await labelled(t.id);
    await saveGoal(goal({ kind: 'funny' }));
    answers.push(async () => { await db.topics.update(t.id, { flags: ['death'] }); return pick(t.id); }, text(FUNNY), OK);
    await prepare(await job(goal({ kind: 'funny' })), Date.now());
    await db.posts.toCollection().modify({ dueAt: Date.now() - 1000 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    await db.channels.update('c1', { normalOff: true });
    await tick();
    expect((await db.posts.toArray()).map((p) => p.state)).not.toContain('published');
    expect(vi.mocked(fetch).mock.calls.filter((c) => String(c[0]).startsWith('https://hook.example'))).toEqual([]);
  });
  it('allows a guessed number only in a sentence that is a guess', () => {
    const base = { calc: [], facts: [{ text: BUS, source: 'a', trusted: true, url: 'https://a.example' }], flags: [], voices: 1, angle: 'question' as const, emotion: 'curiosity' as const, style, earlier: [], sourceTexts: [BUS], now: Date.now() };
    const bad = (t: string, kind: 'prediction' | 'normal' = 'prediction', s = style) => guard({ ...base, text: t, kind, style: s }).filter((c) => !c.ok).map((c) => c.name);
    expect(bad(GUESS)).toEqual([]);
    expect(bad(GUESS, 'normal')).toContain('Facts');
    expect(bad(GUESS.replace('maybe 7 of 10 friends will', 'they walk. 7 of 10 friends'))).toContain('Facts');
    expect(bad(FUNNY.replace('My wallet asked', 'The wallet asks'))).toContain('Clear guess');
    expect(bad(`${GUESS} This is guaranteed.`)).toContain('Clear guess');
    const bn = { ...style, language: 'Bangla' };
    const facts = [{ text: 'রোববার থেকে ঢাকায় বাসভাড়া ২৫ থেকে বেড়ে ৩০ টাকা হচ্ছে', source: 'a', trusted: true, url: 'https://a.example' }];
    const b = (t: string) => guard({ ...base, facts, sourceTexts: [], text: t, kind: 'prediction', style: bn }).filter((c) => !c.ok && c.name !== 'Format').map((c) => c.name);
    const plain = 'বাসভাড়া ২৫ থেকে ৩০ টাকা হচ্ছে। প্রতিদিন যারা দুইবার যাতায়াত করেন, তাদের খরচ বাড়বে। আপনার কী মত?';
    expect(b(plain)).toContain('Clear guess');
    expect(b(`${plain} আমার ধারণা, সাইকেলের দোকানে ভিড় হয়তো ৭০ ভাগ বাড়বে।`)).toEqual([]);
    expect(b(`${plain} হয়তো মানুষ হাঁটবে। ভিড় ৭০ ভাগ বাড়বে।`)).toContain('Facts');
    expect(b(`${plain} মনে হয় সবাই হাঁটবে। নিশ্চিতভাবে ভাড়া আরও বেশি হবে।`)).toContain('Clear guess');
  });
  it('knows a guess from a claim in both languages', () => {
    const facts = [{ text: BUS, source: 'a', trusted: true, url: 'https://a.example' }];
    const guess = (t: string) => guard({ text: t, calc: [], facts, flags: [], voices: 1, angle: 'question', emotion: 'curiosity', kind: 'prediction', style, earlier: [], sourceTexts: [], now: Date.now() }).find((c) => c.name === 'Clear guess')!.ok;
    for (const t of ['Prediction: the red team wins.', 'Prices may fall next week.', 'I expect a long queue.', 'I’m guessing it will rain.', 'Nobody knows for sure, but I think it helps.', 'কিছুই নিশ্চিত নয়, তবে হয়তো বৃষ্টি হবে।', 'ভাড়া আরও বাড়তে পারে।', 'হয়তো সবাই হাঁটবে।']) expect([t, guess(t)]).toEqual([t, true]);
    for (const t of ['It is 100% sure they win. I think so.', 'He could not open the door.', 'In May people paid more.', 'তারা চোর ধরতে পারেনি।', 'হয়তো ভালো। অবশ্যই ভাড়া বেশি হবে।', 'They win.']) expect([t, guess(t)]).toEqual([t, false]);
  });
  it('no joke about a story that was not looked at yet', async () => {
    await put('a', 'Two parked buses burn in the night near the old market');
    const t = (await db.topics.toArray())[0];
    answers.push('nonsense', 'nonsense');
    expect(await namedCandidates(await job(goal({ kind: 'funny' })), style, Date.now()).catch(() => [])).toEqual([]);
    await db.aiCalls.clear(); mem.local.state = {};
    answers.length = 0;
    answers.push(J({ topics: [{ id: t.id, label: 'Two buses burn', category: 'crime', flags: [], same_as: null }] }));
    expect(await namedCandidates(await job(goal({ kind: 'funny' })), style, Date.now())).toEqual([]);
    expect(await namedCandidates(await job(goal()), style, Date.now())).toHaveLength(1);
  });
  it('a joke rests on a sad day, without asking the AI', async () => {
    await put('a', BUS);
    await labelled((await topic('Bus')).id);
    await db.topics.add({ ...(await topic('Bus')), id: 'sad', label: 'Ferry sinks', flags: ['death'], score: 90, voices: 6, firstSeen: Date.now() });
    const g = goal({ kind: 'funny', when: 'new' });
    await saveGoal(g);
    expect(await prepare(await job(g), Date.now())).toBeNull();
    expect(prompts).toHaveLength(0);
    expect((await db.goals.get('g1'))!.nextSlotAt).toBeGreaterThan(Date.now() + 50 * 60_000);
  });
  it('a refused joke does not take the story from normal posts', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    const g = goal({ kind: 'funny' });
    await saveGoal(g);
    answers.push(pick(t.id), async () => { throw new AiError('REFUSED', 'no', false); });
    expect(await prepare(await job(g), Date.now())).toBeNull();
    expect((await db.topics.get(t.id))!.ignored).toBe(false);
    expect(await passedBy('g1')).toEqual([t.id]);
    expect(await candidates(jobOf(channel(), null), style, Date.now())).toHaveLength(1);
  });
  it('new times chosen during the writing are used', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    const g = goal({ when: 'fixed', times: ['03:00'], days: [new Date().getDay()] });
    await saveGoal(g);
    answers.push(pick(t.id), async () => { await saveGoal({ ...g, when: 'new', days: [0, 1, 2, 3, 4, 5, 6] }); return text(FUNNY); });
    await prepare(await job(g), Date.now());
    expect((await db.goals.get('g1'))!.nextSlotAt).toBeLessThan(Date.now() + H);
  });
  it('stories that do not fit are judged once, not again and again', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    const g = goal({ scope: 'some', sourceIds: ['a'], pick: 'new', when: 'new' });
    await saveGoal(g);
    answers.push(J({ picks: [], wait_reason: 'Not funny.' }));
    expect(await prepare(await job(g), Date.now())).toBeNull();
    expect(await passedBy('g1')).toEqual([t.id]);
    expect(await prepare(await job(g), Date.now())).toBeNull();
    expect(prompts).toHaveLength(1);
    // The user may still ask, and a changed goal looks again.
    await saveGoal({ ...g, idea: 'Anything about buses.' });
    expect(await passedBy('g1')).toEqual([]);
  });
  it('says so when the user asks and nothing fits, instead of taking a wrong story', async () => {
    await put('a', BUS);
    await labelled((await topic('Bus')).id);
    await saveGoal(goal());
    answers.push(J({ picks: [], wait_reason: 'No football.' }));
    await expect(handlers.postNow({ channelId: 'c1', goalId: 'g1' })).rejects.toThrow('No football.');
    expect(await db.posts.count()).toBe(0);
  });
  it('one AI answer that cannot be used does not stop the other goals', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    await db.channels.update('c1', { normalOff: true });
    await saveGoal(goal({ id: 'g1', createdAt: 1, when: 'new' }));
    await saveGoal(goal({ id: 'g2', name: 'Second', createdAt: 2, when: 'new' }));
    answers.push('nonsense', 'nonsense', pick(t.id), text(FUNNY));
    await tick();
    const said = (await db.activity.toArray()).filter((a) => /Something went wrong/.test(a.text));
    expect(said).toEqual([]);
    expect((await db.goals.get('g1'))!.nextSlotAt).toBeGreaterThan(Date.now());
  });
});

describe('several goals on one channel', () => {
  it('never tell one story twice and keep some minutes between posts', async () => {
    await put('a', BUS);
    await put('a', 'Cricket team wins the final against India by five wickets');
    const [bus, cricket] = [await topic('Bus'), await topic('Cricket')];
    await labelled(bus.id); await labelled(cricket.id, 'sport');
    const [a, b] = [goal(), goal({ id: 'g2', name: 'Other' })];
    await saveGoal(a); await saveGoal(b);
    const at = Date.now();
    answers.push(pick(bus.id), text(FUNNY));
    const p1 = (await prepare(await job(a), at))!;
    expect((await candidates(await job(b), style, Date.now())).map((k) => k.topic.id)).toEqual([cricket.id]);
    answers.push(pick(cricket.id), text('What an evening for cricket! The team beat India by five wickets and the whole street forgot its dinner. Somewhere tonight a small girl is asking for her first bat, and her father is already looking for one. Which moment will stay with you?'));
    const p2 = (await prepare(await job(b), at))!;
    expect([p1.state, p2.state]).toEqual(['scheduled', 'scheduled']);
    expect(Math.abs(p2.dueAt - p1.dueAt)).toBeGreaterThanOrEqual(10 * 60_000);
  });
  it('count their own posts, with one limit for the whole channel', () => {
    const now = new Date(2026, 11, 24, 12).getTime();
    const c = { ...channel(), postsPerDay: 5 };
    const goals = [goal({ postsPerDay: 3 }), goal({ id: 'g2', postsPerDay: 4 }), goal({ id: 'g3', postsPerDay: 9, enabled: false }), goal({ id: 'g4', channelId: 'gone' })];
    expect(jobsFrom([c], goals).map((j) => j.goal?.id ?? '')).toEqual(['', 'g1', 'g2']);
    expect(plannedToday(jobsFrom([c], goals), now)).toBe(12);
    expect(plannedToday(jobsFrom([{ ...c, maxPerDay: 6 }], goals), now)).toBe(6);
    expect(plannedToday(jobsFrom([{ ...c, normalOff: true }], goals), now)).toBe(7);
    expect(jobsFrom([{ ...c, enabled: false }], goals)).toEqual([]);
  });
  it('the channel limit stops the next goal', async () => {
    await put('a', BUS);
    await labelled((await topic('Bus')).id);
    await db.channels.update('c1', { normalOff: true, maxPerDay: 1 });
    const g = goal({ when: 'new' });
    await saveGoal(g);
    await db.posts.put({ id: 'x', channelId: 'c1', topicId: 't', topicLabel: 'Else', state: 'published', dueAt: Date.now(), publishedAt: Date.now(), createdAt: Date.now(), text: 'x', results: [] } as unknown as Post);
    await tick();
    expect(prompts).toHaveLength(0);
  });
  it('learn from their own posts only', async () => {
    const old = (id: string, goalId?: string): Post => ({ id, channelId: 'c1', goalId, topicId: id, topicLabel: id, category: 'sport', angle: 'question', emotion: 'joy', state: 'published', text: 'x', publishedAt: Date.now() - 80 * H, dueAt: 0, createdAt: 0, results: [], ratio: null, resultStep: 2 } as unknown as Post);
    for (let i = 0; i < 12; i++) { await db.posts.put(old(`n${i}`)); await saveResult((await db.posts.get(`n${i}`))!, { likes: 10 + i, comments: 2, shares: 1 }); }
    for (let i = 0; i < 12; i++) { await db.posts.put(old(`g${i}`, 'g1')); await saveResult((await db.posts.get(`g${i}`))!, { likes: 500, comments: 90, shares: 9 }); }
    expect(new Set((await db.learnings.toArray()).map((l) => l.channelId))).toEqual(new Set(['c1', 'g1']));
    // Ten times the likes of the normal posts, but usual for this goal: nothing special to learn.
    expect(await learnt('g1')).toBe('');
    expect(await learnt('c1')).toContain('+');
  });
});

describe('changing a goal', () => {
  const waiting = async (g: Goal) => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    await saveGoal(g);
    answers.push(pick(t.id), text(FUNNY));
    return (await prepare(await job(g), Date.now() - 1000))!;
  };
  const send = async () => { const f = vi.fn(async (..._a: unknown[]) => new Response('{}')); vi.stubGlobal('fetch', f); await db.channels.toCollection().modify({ normalOff: true, nextSlotAt: Date.now() + 9e6 }); await db.goals.toCollection().modify({ nextSlotAt: Date.now() + 9e6 }); await tick(); return f.mock.calls.filter((c) => String(c[0]).startsWith('https://hook.example')).length; };
  it('a post goes out through its goal', async () => { const p = await waiting(goal()); expect(p.state).toBe('scheduled'); expect(await send()).toBe(1); expect((await db.posts.get(p.id))!.state).toBe('published'); });
  it('turned off: its waiting post stays home', async () => { const p = await waiting(goal()); await db.goals.update('g1', { enabled: false }); expect(await send()).toBe(0); expect(await db.posts.get(p.id)).toMatchObject({ state: 'expired', message: 'The goal is turned off.' }); });
  it('moved to another channel: the old post does not go to the old place', async () => { const p = await waiting(goal()); await db.goals.update('g1', { channelId: 'c2' }); expect(await send()).toBe(0); expect((await db.posts.get(p.id))!.state).toBe('expired'); });
  it('a fixed time outside posting hours is still used', async () => {
    const p = await waiting(goal({ when: 'fixed' }));
    const h = (n: number) => `${String((new Date().getHours() + n) % 24).padStart(2, '0')}:00`;
    await db.goals.update('g1', { from: h(2), to: h(3) });
    expect(await send()).toBe(1);
    expect((await db.posts.get(p.id))!.state).toBe('published');
  });
  it('new instructions remove posts written for the old ones, but new times do not', async () => {
    const g = goal();
    const p = await waiting(g);
    await saveGoal({ ...g, postsPerDay: 7, name: 'Renamed' });
    expect(await db.posts.get(p.id)).toBeTruthy();
    await saveGoal({ ...g, idea: 'Something else.' });
    expect(await db.posts.get(p.id)).toBeUndefined();
  });
  it('changed during the writing: that post is not used', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    const g = goal();
    await saveGoal(g);
    answers.push(pick(t.id), async () => { await saveGoal({ ...g, idea: 'New idea.' }); return text(FUNNY); });
    expect((await prepare(await job(g), Date.now()))!.state).toBe('expired');
    // The story is free for the changed goal.
    expect(await candidates(await job((await db.goals.get('g1'))!), style, Date.now())).toHaveLength(1);
  });
  it('“ask me first” holds the post although Autopilot is on', async () => {
    const p = await waiting(goal({ review: true }));
    expect(p.state).toBe('waiting_review');
    expect(await send()).toBe(0);
    await db.posts.update(p.id, { state: 'scheduled', manual: true, approved: true });
    expect(await send()).toBe(1);
  });
  it('deleting it, or its channel, leaves nothing behind that could post', async () => {
    const p = await waiting(goal());
    await deleteGoal('g1');
    expect(await db.posts.get(p.id)).toBeUndefined();
    await db.goals.put(goal({ id: 'g5' }));
    await deleteChannel('c1');
    expect(await db.goals.count()).toBe(0);
  });
});

describe('time and backup', () => {
  it('“as soon as something new appears” is ready at once, inside posting hours', () => {
    const now = new Date(2026, 11, 24, 12).getTime();
    const g = jobOf(channel(), goal({ when: 'new', from: '08:00', to: '23:00' }));
    expect(nextSlot(g, 0, now)).toBe(now);
    expect(nextSlot(g, now - 60_000, now)).toBe(now + 14 * 60_000);
    expect(new Date(nextSlot(g, 0, new Date(2026, 11, 24, 23, 30).getTime())!).getHours()).toBe(8);
  });
  it('a new story is written and sent without waiting for a time', async () => {
    await db.channels.update('c1', { normalOff: true });
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    await saveGoal(goal({ scope: 'some', sourceIds: ['a'], pick: 'new', when: 'new' }));
    answers.push(pick(t.id), text(FUNNY));
    await tick();
    expect((await db.posts.toArray())[0]).toMatchObject({ state: expect.stringMatching(/scheduled|published/) });
    expect((await db.posts.toArray())[0].dueAt).toBeLessThanOrEqual(Date.now());
  });
  it('a new story from its source wakes the goal, news from elsewhere does not', async () => {
    await put('a', BUS);
    await db.goals.put(goal({ scope: 'some', sourceIds: ['a'], pick: 'new', when: 'new', nextSlotAt: 5 }));
    await new Promise((r) => setTimeout(r, 5));
    await put('b', 'Cricket team wins the final against India by five wickets');
    expect((await db.goals.get('g1'))!.nextSlotAt).toBe(5);
    await new Promise((r) => setTimeout(r, 5));
    await put('a', 'Metro rail will run until midnight from next month');
    expect((await db.goals.get('g1'))!.nextSlotAt).toBe(0);
  });
  it('goes into the backup and comes back; old backups still work', async () => {
    await db.goals.put(goal({ idea: 'Keep me.' }));
    const file = await exportAll();
    await db.goals.clear();
    await importAll(file);
    expect(await db.goals.get('g1')).toMatchObject({ idea: 'Keep me.', nextSlotAt: 0 });
    const old = JSON.parse(file);
    delete old.goals;
    await importAll(JSON.stringify(old));
    expect(await db.goals.count()).toBe(1);
  });
  it('a sample for an unsaved goal is not saved', async () => {
    await put('a', BUS);
    const t = await topic('Bus');
    await labelled(t.id);
    answers.push(pick(t.id), text(GUESS), OK);
    const [p] = await handlers.sample({ count: 1, goal: goal({ kind: 'prediction' }) });
    expect(p.kind).toBe('prediction');
    expect(p.checks.every((c) => c.ok)).toBe(true);
    expect(await db.posts.count() + (await db.goals.count())).toBe(0);
  });
});
