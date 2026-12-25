import { AiError } from '@/ai/errors';
import { NoAi } from '@/ai/router';
import { keepAlive, KeyedMutex, sleep } from './async';
import { candidates, decide, namedCandidates, never, newPost, sayDropped, styleOf, write, ruleOf, type Candidate, type Pick } from './brain';
import { ApiError, findPost, pageFeed, pageResult, postToPage, sendWebhook, usesBrowser } from './channels';
import { cleanUp, db, DAY, HOUR, log, MIN } from './db';
import { allJobs, contentOf, jobName, jobOf, keyOf, passOver, unfit, type Job } from './goals';
import { facebookOpen, Paused, pendingInGroup, publish, Stopped, visit } from './facebook';
import { CHEERFUL, DENIAL, TRAGIC } from './guard';
import { saveResult, STEPS } from './learn';
import { notify } from './notify';
import { nextSlot, targetToday, windowAt } from './pace';
import { countVisit, readFacebookTurn, readFeeds, readingRest, rescore } from './reader';
import { activeMode, getSettings, getState, saveState, type Mode } from './settings';
import { closeWork } from './window';
import type { Channel, Post } from './types';

/** A post is written this long before its time, so slow AI accounts keep up. */
const LEAD = 8 * MIN;
const LATE = 45 * MIN;
export const COUNTED: Post['state'][] = ['scheduled', 'waiting_review', 'submitting', 'uncertain', 'published', 'pending_approval', 'practice', 'needs_attention'];

/* ---------- One tick, three lanes ---------- */

const busy = new Set<string>();
async function lane(name: string, work: () => Promise<unknown>) {
  if (busy.has(name)) return;
  busy.add(name);
  try { await work(); }
  catch (e) {
    if (!(e instanceof Stopped || e instanceof Paused)) { console.error(name, e); await log('bad', `Something went wrong: ${e instanceof Error ? e.message : String(e)}`).catch(() => undefined); }
  } finally { busy.delete(name); }
}

let recovered: Promise<void> | null = null;
/** Runs once when the worker starts. A post that was being sent is looked for, never sent again. */
export function recover(): Promise<void> {
  return (recovered ??= (async () => {
    const { booted } = await chrome.storage.session.get('booted');
    if (!booted) {
      await chrome.storage.session.set({ booted: true });
      const s = await getSettings();
      if (!s.resumeAfterRestart && s.setupDone && !s.paused) await chrome.storage.local.set({ settings: { ...s, paused: true } });
    }
    await closeWork();
    await db.posts.where('state').equals('submitting').modify({ state: 'uncertain', verifyAt: Date.now() + 30_000, verifyCount: 0, message: 'Interrupted while posting. Checking whether it went out.' });
  })());
}

export async function tick() {
  await recover();
  const s = await getSettings();
  const now = Date.now();
  await saveState({ lastTickAt: now });
  if (!s.setupDone || s.paused) return;
  await keepAlive(() => Promise.all([
    lane('feeds', async () => { if (await readFeeds()) await rescore(); }),
    lane('brain', brainWork),
    lane('direct', directWork),
    lane('facebook', facebookWork),
    lane('care', care),
  ]));
}

/* ---------- Brain lane ---------- */

/** Small notes that must outlive the worker, which Chrome stops between two ticks. */
const recall = async <T>(key: string) => (await chrome.storage.session.get(key))[key] as T | undefined;
const keep = (key: string, value: unknown) => chrome.storage.session.set({ [key]: value });
async function sayOnce(key: string, level: 'info' | 'warn', text: string, every = 2 * HOUR) {
  if (Date.now() - ((await recall<number>(`said:${key}`)) ?? 0) < every) return;
  await keep(`said:${key}`, Date.now());
  await log(level, text);
}

/** Practice posts were not published, so they do not count once real posting starts. */
async function counted() {
  const practising = activeMode(await getSettings()) === 'practice';
  return (p: Post) => COUNTED.includes(p.state) && (practising || p.state !== 'practice');
}
async function countedToday(now: number) {
  const start = new Date(now).setHours(0, 0, 0, 0);
  return (await db.posts.where('dueAt').between(start, start + DAY).toArray()).filter(await counted());
}
/** A post belongs to a goal, or to the normal posts of its channel. */
const isOf = (j: Job) => (p: Post) => p.channelId === j.id && (p.goalId ?? '') === (j.goal?.id ?? '');
const plan = (j: Job, at: number) => (j.goal ? db.goals.update(j.goal.id, { nextSlotAt: at }) : db.channels.update(j.id, { nextSlotAt: at }));
const lastPost = async (j: Job) => Math.max(0, ...(await db.posts.where('channelId').equals(j.id).toArray()).filter(isOf(j)).filter(await counted()).map((p) => p.publishedAt || p.dueAt));

/** Something new goes out when it is found, so it is not written ahead of a time. */
const leadOf = (j: Job) => (j.when === 'new' ? 0 : LEAD);

async function brainWork() {
  // Practice is over: its next times came from posts that were never published, so they are planned again.
  const practising = activeMode(await getSettings()) === 'practice';
  const { practising: before } = await getState();
  if (!!before !== practising) {
    if (!practising) { await db.channels.toCollection().modify({ nextSlotAt: 0 }); await db.goals.toCollection().modify({ nextSlotAt: 0 }); }
    await saveState({ practising });
  }
  for (const key of (await allJobs()).map(keyOf)) {
    if ((await getSettings()).paused) return;
    // Writing takes minutes: the next one is read again, with what the user changed meanwhile.
    const c = (await allJobs()).find((j) => keyOf(j) === key);
    if (!c) continue;
    const now = Date.now();
    const last = await lastPost(c);
    if (!c.nextSlotAt || c.nextSlotAt < now - LATE) {
      const at = nextSlot(c, last, now);
      await plan(c, at ?? 0);
      if (!at) continue;
      c.nextSlotAt = at;
    }
    const today = await countedToday(now);
    const { accountPostsPerDay } = await getSettings();
    if (today.filter(isOf(c)).length >= targetToday(c, now)) continue;
    if (c.maxPerDay && today.filter((p) => p.channelId === c.id).length >= c.maxPerDay) continue;
    if (accountPostsPerDay && usesBrowser(c)) {
      const all = new Set((await db.channels.toArray()).filter(usesBrowser).map((x) => x.id));
      if (today.filter((p) => all.has(p.channelId)).length >= accountPostsPerDay) continue;
    }
    const hot = c.breaking && now - ((await recall<number>(`hot:${c.id}`)) ?? 0) > 30 * MIN ? await breakingTopic(c, last, now) : null;
    if (!hot && c.nextSlotAt - now > leadOf(c)) continue;
    const p = await prepare(c, hot ? now : c.nextSlotAt, hot ? { only: hot, breaking: true } : {});
    // It did not work out: the next try for breaking news is in half an hour.
    if (hot && (!p || p.state === 'dropped')) await keep(`hot:${c.id}`, now);
  }
}

/** A story breaking right now that this channel has not covered. */
async function breakingTopic(c: Channel, last: number, now: number): Promise<string | null> {
  if (now - last < 20 * MIN || !windowAt(c, now)?.open) return null;
  const hot = (await db.topics.where('score').aboveOrEqual(85).toArray()).filter((t) => !t.ignored && t.voices >= 3 && now - t.firstSeen < 6 * HOUR && t.stage !== 'fading').sort((a, b) => b.score - a.score);
  if (!hot.length) return null;
  // Without some days of history the score says less, so more sources must agree.
  const first = await db.sources.orderBy('id').toArray().then((l) => Math.min(now, ...l.map((s) => s.createdAt)));
  const mine = new Set((await db.posts.where('channelId').equals(c.id).toArray()).filter((p) => p.createdAt > now - 2 * DAY).map((p) => p.topicId));
  const list = await candidates(c, (await getSettings()).style, now);
  return hot.find((t) => !mine.has(t.id) && (now - first > 3 * DAY || t.voices >= 5) && list.some((k) => k.topic.id === t.id))?.id ?? null;
}

/** Picks kept for channels that post often, so one decision serves several posts. */
interface Kept { at: number; list: Pick[] }
/** One post is chosen and written at a time, so two never take the same story. */
const writing = new KeyedMutex();

export interface PrepareOptions { only?: string; breaking?: boolean; manual?: boolean }
/** Chooses a topic, writes the post, checks it and queues it. Returns the post, or null when nothing fits. */
export const prepare = (c: Job, dueAt: number, o: PrepareOptions = {}) => writing.run('post', () => prepareNow(c, dueAt, o));
async function prepareNow(c: Job, dueAt: number, o: PrepareOptions): Promise<Post | null> {
  const s = await getSettings();
  const now = Date.now();
  // A failed slot is tried again soon, with newer topics.
  const later = (min: number) => (o.manual || o.breaking ? undefined : plan(c, (c.when === 'new' ? now : Math.max(dueAt, now)) + min * MIN + leadOf(c)));
  // The user may have asked for this story while the breaking news waited its turn.
  if (o.breaking && (await db.posts.where('topicId').equals(o.only!).filter((p) => p.channelId === c.id && now - p.createdAt < 2 * DAY).count())) return null;
  let pick: Pick | undefined;
  let list: Candidate[] = [];
  try {
    if (c.goal?.kind === 'funny' && !o.manual) {
      // The joke would be stopped before it goes out, so it is not written at all.
      const sad = await sadToday(now);
      if (sad) { await later(60); await sayOnce(`sad:${c.goal.id}`, 'info', `“${c.goal.name}” rests today: a joke does not fit beside “${sad.label}”.`, 12 * HOUR); return null; }
    }
    list = await namedCandidates(c, s.style, now, o.only, o.manual);
    if (!list.length) {
      // Looking at a few chosen sources costs nothing, so that goal looks often.
      await later(c.when === 'new' && c.goal?.scope === 'some' ? 2 : 10);
      if (o.manual) throw new Error(c.goal ? 'Nothing fits this goal now. Check its sources and topics, or wait for new posts. Serious news needs two sources that report it.' : 'No topic is ready yet. A post needs at least one trusted source, and two for serious news.');
      await sayOnce(`none:${keyOf(c)}`, 'info', c.goal ? `No ${c.goal.pick === 'new' ? 'new' : 'strong enough'} story for the goal “${jobName(c)}” now. Autopost keeps looking.` : `No strong topic for “${c.name}” now. Autopost keeps looking.`, c.when === 'new' ? 12 * HOUR : undefined);
      return null;
    }
    const kept = await recall<Kept>(`picks:${keyOf(c)}`);
    if (!o.only && kept && now - kept.at < HOUR) while (!pick && kept.list.length) { const p = kept.list.shift()!; if (list.some((k) => k.topic.id === p.topicId)) pick = p; }
    if (pick) await keep(`picks:${keyOf(c)}`, kept);
    if (!pick) {
      const d = await decide(c, s.style, list, !o.only && c.when !== 'new' && c.postsPerDay >= 20 ? 5 : 1, !!o.only || (!!o.manual && !c.goal));
      if (!d.picks.length) {
        if (o.manual) throw new Error(`${c.goal ? 'Nothing fits this goal now' : 'No topic is worth a post now'}${d.why ? `: ${d.why}` : '.'}`);
        // These stories were judged once; the next question is only about newer ones.
        if (c.goal) await passOver(c.goal.id, list.map((k) => k.topic.id));
        await later(c.when === 'new' ? 5 : 20);
        await sayOnce(`wait:${keyOf(c)}`, 'info', `The AI chose to wait for “${jobName(c)}”${d.why ? `: ${d.why}` : '.'}`);
        return null;
      }
      pick = d.picks[0];
      if (!o.only) await keep(`picks:${keyOf(c)}`, { at: now, list: d.picks.slice(1) });
    }
    let post = await compose(c, list.find((k) => k.topic.id === pick!.topicId)!, pick, dueAt, o);
    // The first topic did not pass the checks: one more try with the next best.
    if (post.state === 'dropped' && !o.only) {
      const next = list.find((k) => k.topic.id !== pick!.topicId);
      if (next) {
        const d = await decide(c, s.style, [next], 1, !c.goal);
        if (d.picks[0]) { pick = d.picks[0]; post = await compose(c, next, pick, dueAt, o); }
      }
    }
    if (post.state === 'dropped') { await later(10); return post; }
    if (post.state === 'expired') { if (!o.manual) await plan(c, 0); return post; }
    // The times may have been changed during the writing.
    const cur = (await allJobs()).find((j) => keyOf(j) === keyOf(c)) ?? c;
    if (!o.manual) await plan(c, nextSlot(cur, Math.max(dueAt, now), Date.now()) ?? 0);
    return post;
  } catch (e) {
    if (e instanceof AiError && e.code === 'REFUSED') {
      await later(5);
      const topic = o.only ?? pick?.topicId;
      // Refusing a joke says nothing about a normal post on the same story.
      if (c.goal) { if (!o.manual) await passOver(c.goal.id, topic ? [topic] : list.map((k) => k.topic.id)); }
      else if (topic && !(o.manual && !o.only)) await db.topics.update(topic, { ignored: true });
      await log('info', `The AI refused a topic for “${jobName(c)}”. Another topic will be used.`);
      if (o.manual) throw new Error('The AI refused this topic. Choose another one.');
      return null;
    }
    if (e instanceof NoAi) {
      await later(5);
      await sayOnce('noai', 'warn', e.message, HOUR);
      if (o.manual) throw e;
      return null;
    }
    // An answer that cannot be used must not be asked for again at once, or hold up the other goals.
    if (e instanceof AiError && !o.manual) {
      await later(10);
      await sayOnce(`ai:${keyOf(c)}`, 'warn', `No post for “${jobName(c)}”: ${e.message}`, HOUR);
      return null;
    }
    throw e;
  }
}

async function compose(c: Job, k: Candidate, p: Pick, dueAt: number, o: PrepareOptions): Promise<Post> {
  const s = await getSettings();
  const d = await write(c, s.style, k, p, { asked: !!o.manual && !!o.only });
  const post = newPost(c, k, d, Math.max(dueAt, Date.now()), { breaking: !!o.breaking, manual: !!o.manual });
  const askFirst = ruleOf(k.topic.flags, styleOf(c, s.style)) === 'ask';
  // Settings may have changed during the writing.
  const mode = activeMode(await getSettings());
  if (post.state === 'scheduled' && (mode === 'review' || askFirst || (c.goal?.review && mode !== 'practice'))) post.state = 'waiting_review';
  // Two channels never post on one topic at the same time.
  const near = (await db.posts.where('topicId').equals(post.topicId).toArray()).filter((x) => x.channelId !== c.id && ['scheduled', 'published'].includes(x.state)).map((x) => x.publishedAt || x.dueAt);
  while (!o.manual && near.some((t) => Math.abs(t - post.dueAt) < 20 * MIN)) post.dueAt += 10 * MIN;
  // Several goals can share a channel: their posts keep some minutes between them.
  const others = (await db.posts.where('channelId').equals(c.id).toArray()).filter((x) => !isOf(c)(x) && ['scheduled', 'waiting_review', 'submitting', 'uncertain', 'published'].includes(x.state)).map((x) => x.publishedAt || x.dueAt);
  const space = Math.min(10, 720 / Math.max(1, (await allJobs()).filter((j) => j.id === c.id).reduce((n, j) => n + j.postsPerDay, 0))) * MIN;
  while (!o.manual && others.some((t) => Math.abs(t - post.dueAt) < space)) post.dueAt += space;
  // The goal was changed or removed while this was being written.
  const goal = c.goal && (await db.goals.get(c.goal.id));
  if (c.goal && post.state !== 'dropped' && (!goal || contentOf(goal) !== contentOf(c.goal))) Object.assign(post, { state: 'expired', message: 'The goal was changed while this was being written.' });
  await db.posts.add(post);
  if (post.state === 'dropped') await sayDropped(post);
  else if (post.state !== 'expired') await log('info', `Wrote a post for “${jobName(c)}” about “${post.topicLabel}”${post.state === 'waiting_review' ? '. It waits for your approval' : ''}.`);
  if (post.state === 'waiting_review') await notify(`review:${post.id}`, 'A post is ready for you', post.text.slice(0, 120));
  return post;
}

/* ---------- Sending ---------- */

/** A tragedy that everybody talks about now. */
const sadToday = async (now: number, except?: string) => (await db.topics.where('score').aboveOrEqual(80).toArray()).find((t) => t.voices >= 4 && now - t.firstSeen < 18 * HOUR && t.flags.some((f) => TRAGIC.includes(f)) && t.id !== except);
/** Fixed times are the user's own choice, so posting hours do not limit them. */
const openNow = (c: Job, p: Post, now: number) => !!windowAt(c.when === 'fixed' && !p.breaking ? { ...c, from: '00:00', to: '00:00' } : c, now)?.open;

const mustAsk = (mode: Mode, c: Job) => mode === 'review' || (!!c.goal?.review && mode !== 'practice');
/** The channel as the goal of this post uses it. */
const withGoal = async (p: Post, c: Channel): Promise<Job> => jobOf(c, (p.goalId && (await db.goals.get(p.goalId))) || null);
/** Checks made at the last moment. Returns false when the post must not go out now. */
async function lastCheck(p: Post, c: Job | undefined): Promise<boolean> {
  const now = Date.now();
  // Nothing here may undo what the user did to the post in the meantime.
  const change = (d: Partial<Post>) => db.posts.where('id').equals(p.id).and((x) => x.state === 'scheduled' && x.text === p.text && !((x.holdUntil ?? 0) > Date.now())).modify(d);
  const end = async (state: Post['state'], message: string) => { if (await change({ state, message })) await log('info', `Not posted (“${p.topicLabel}”): ${message}`); return false; };
  if (!c) return end('expired', 'The channel was removed.');
  if (!c.enabled && !p.manual) return end('expired', 'The channel is turned off.');
  if (p.goalId && !c.goal) return end('expired', 'The goal was removed.');
  if (c.goal && c.goal.channelId !== p.channelId) return end('expired', 'The goal posts to another channel now.');
  if (!p.manual && (c.goal ? !c.goal.enabled : c.normalOff)) return end('expired', c.goal ? 'The goal is turned off.' : 'Normal posts are turned off for this channel.');
  if (now - p.dueAt > (p.manual ? 6 * HOUR : LATE)) return end('expired', 'Its time passed while Autopost could not post.');
  if (!p.manual && !openNow(c, p, now)) return end('expired', 'Outside posting hours.');
  if (mustAsk(activeMode(await getSettings()), c) && !p.approved) {
    if (await change({ state: 'waiting_review' })) await notify(`review:${p.id}`, 'A post is ready for you', p.text.slice(0, 120));
    return false;
  }
  const topic = await db.topics.get(p.topicId);
  const no = topic && unfit(c.goal?.kind, topic, styleOf(c, (await getSettings()).style));
  if (no) return end('expired', no);
  if (topic && never(topic.flags)) return end('expired', 'Autopost never posts about this kind of story.');
  if (topic?.ignored && !p.manual) return end('expired', 'You ignored this topic.');
  if (!p.manual && CHEERFUL.includes(p.emotion)) {
    const sad = await sadToday(now, p.topicId);
    if (sad) return end('expired', `A cheerful post does not fit today: “${sad.label}”.`);
  }
  // News moved on since it was written: write it again with today's facts.
  if (topic && !p.manual && now - p.writtenAt > 40 * MIN) {
    const kept = new Set((await db.sources.toArray()).filter((x) => x.goalOnly && !(c.goal?.scope === 'some' && c.goal.sourceIds.includes(x.id))).map((x) => x.id));
    const newer = await db.items.where('topicId').equals(topic.id).filter((i) => i.firstSeenAt > p.writtenAt && !kept.has(i.sourceId)).count();
    if (newer) {
      const s = await getSettings();
      const k = (await candidates(c, s.style, now, topic.id))[0]; // Checks the rules again.
      if (!k) return end('expired', 'The facts can no longer be confirmed.');
      let d: Awaited<ReturnType<typeof write>>;
      try { d = await write(c, s.style, k, { topicId: topic.id, angle: p.angle, emotion: p.emotion, reason: p.reason }); }
      catch (e) {
        // One post must not hold up the others.
        if (e instanceof NoAi || e instanceof AiError) return end('expired', `The news changed and it could not be written again: ${e.message}`);
        throw e;
      }
      if (!d.ok) return end('dropped', d.checks.filter((x) => !x.ok).map((x) => x.note).join(' '));
      const ask = ruleOf(k.topic.flags, styleOf(c, s.style)) === 'ask' && !p.approved;
      const fresh = { text: d.text, facts: k.facts, checks: d.checks, angle: d.pick.angle, emotion: d.pick.emotion, writtenAt: now, ...(ask && { state: 'waiting_review' as const }) };
      if (!(await change(fresh))) return false;
      if (ask) { await notify(`review:${p.id}`, 'A post is ready for you', d.text.slice(0, 120)); return false; }
      Object.assign(p, fresh);
    }
  }
  return true;
}
/** Marks the post as being sent. Fails when it was changed, skipped or paused meanwhile. */
const allowed = async (p: Post) => {
  const [s, channel, topic] = await Promise.all([getSettings(), db.channels.get(p.channelId), db.topics.get(p.topicId)]);
  const c = channel && (await withGoal(p, channel));
  if (c && p.goalId && c.goal?.channelId !== p.channelId) return false;
  const mode = activeMode(s);
  return !s.paused && !!c && mode !== 'practice' && (!mustAsk(mode, c) || !!p.approved) && (p.manual || (c.enabled && (c.goal ? c.goal.enabled : !c.normalOff) && openNow(c, p, Date.now()) && !topic?.ignored));
};
const claim = async (p: Post) => (await allowed(p)) && db.transaction('rw', db.posts, async () => {
  const cur = await db.posts.get(p.id);
  if (!cur || cur.state !== 'scheduled' || cur.text !== p.text || (cur.holdUntil ?? 0) > Date.now()) return false;
  await db.posts.update(p.id, { state: 'submitting', submittedAt: Date.now(), verifyCount: 0 });
  return true;
}).then(async (ok) => {
  if (!ok) return false;
  if (await allowed(p)) return true;
  await db.posts.update(p.id, { state: 'scheduled', submittedAt: 0 });
  return false;
});

async function sent(p: Post, c: Channel, d: { link?: string; externalId?: string } = {}) {
  const now = Date.now();
  await db.posts.update(p.id, { state: 'published', publishedAt: p.submittedAt || now, message: '', ...(d.link && { link: d.link }), ...(d.externalId && { externalId: d.externalId }), resultStep: 0, resultAt: c.type === 'webhook' ? 0 : now + STEPS[0] * HOUR });
  await db.channels.update(c.id, { health: 'ok', message: '', failures: 0 });
  await log('good', `Posted to “${c.name}”: ${p.topicLabel}`);
}
async function failed(p: Post, c: Channel, message: string, stopChannel: boolean, clicked = false) {
  // After a click the post may exist: the user is asked, and it is never offered for sending again.
  // A post the user skipped meanwhile stays skipped.
  await db.posts.where('id').equals(p.id).and((x) => clicked || ['scheduled', 'submitting'].includes(x.state)).modify({ state: 'needs_attention', submittedAt: clicked ? p.submittedAt : 0, message });
  const failures = c.failures + 1;
  const stop = stopChannel || failures >= 2;
  await db.channels.update(c.id, { failures, message, health: stop ? 'problem' : c.health, ...(stop && { enabled: false }) });
  await log('bad', `Could not post to “${c.name}”: ${message}${stop ? ' The channel is turned off until you check it.' : ''}`);
  if (stop) await notify(`channel:${c.id}`, `“${c.name}” needs attention`, message);
}
const due = async (want: (c: Channel | undefined) => boolean) => {
  const now = Date.now();
  const list = (await db.posts.where('state').equals('scheduled').toArray()).filter((p) => p.dueAt <= now && !((p.holdUntil ?? 0) > now)).sort((a, b) => Number(b.breaking) - Number(a.breaking) || a.dueAt - b.dueAt);
  const channels = new Map((await db.channels.toArray()).map((c) => [c.id, c]));
  return list.map((p) => ({ p, c: channels.get(p.channelId) })).filter((x) => want(x.c));
};
/** Practice: everything happens except the click. */
async function practice(p: Post, c: Channel) {
  if (!(await db.posts.where('id').equals(p.id).and((x) => x.state === 'scheduled').modify({ state: 'practice', publishedAt: Date.now(), message: 'Practice: this was not posted.' }))) return;
  await log('good', `Practice post for “${c.name}”: ${p.topicLabel}. Nothing was published.`);
}

/** Pages with the official API, and webhooks. No window needed. */
async function directWork() {
  for (const { p, c } of await due((x) => !x || !usesBrowser(x))) {
    if (!(await lastCheck(p, c && (await withGoal(p, c)))) || !c) continue;
    if (activeMode(await getSettings()) === 'practice') { await practice(p, c); continue; }
    if (!(await claim(p))) continue;
    p.submittedAt = Date.now();
    try {
      if (c.type === 'webhook') { await sendWebhook(c, p); await sent(p, c); }
      else { const { id } = await postToPage(c, p.text); await sent(p, c, { externalId: id, link: `https://www.facebook.com/${id}` }); }
    } catch (e) {
      const message = (e as Error).message;
      if (e instanceof ApiError && !e.sure) await db.posts.update(p.id, { state: 'uncertain', verifyAt: Date.now() + MIN, message: 'Facebook did not confirm the post. Checking.' });
      else await failed(p, c, message, e instanceof ApiError && e.token);
    }
  }
  const now = Date.now();
  const channels = new Map((await db.channels.toArray()).filter((c) => c.type === 'page_api').map((c) => [c.id, c]));
  for (const p of await db.posts.where('state').equals('uncertain').toArray()) {
    const c = channels.get(p.channelId);
    if (c && p.verifyAt <= now) await verified(p, c, await pageFeed(c).then((f) => findPost(p, f)).catch(() => undefined));
  }
  for (const p of await db.posts.where('state').equals('published').toArray()) {
    const c = channels.get(p.channelId);
    if (!c || !p.resultAt || p.resultAt > now || !p.externalId) continue;
    try { await saveResult(p, await pageResult(c, p.externalId)); }
    catch { await db.posts.update(p.id, { resultAt: now + HOUR }); }
  }
}

async function verified(p: Post, c: Channel, hit: { url: string; externalId: string } | undefined) {
  if (hit) return sent(p, c, { link: hit.url, externalId: hit.externalId });
  const n = p.verifyCount + 1;
  if (n < 3) return void (await db.posts.update(p.id, { verifyCount: n, verifyAt: Date.now() + n * 5 * MIN }));
  await db.posts.update(p.id, { verifyCount: n, state: 'needs_attention', message: 'Autopost could not find this post after sending it. Look at your page before posting it again.' });
  await log('warn', `Not sure whether a post reached “${c.name}”. It will not be sent again.`);
  const failures = c.failures + 1;
  await db.channels.update(c.id, { failures, message: 'The last post could not be confirmed.', ...(failures >= 2 && { enabled: false, health: 'problem' as const }) });
  if (failures >= 2) await notify(`channel:${c.id}`, `“${c.name}” needs attention`, 'Two posts in a row could not be confirmed.');
}

/* ---------- Facebook lane: posts first, then checks, results and reading ---------- */

const pageOf = (c: Channel) => c.url || `https://www.facebook.com/${c.targetId}`;
async function facebookWork() {
  for (let i = 0; i < 40; i++) {
    if ((await getSettings()).paused || !(await facebookOpen())) return;
    if ((await sendNext()) || (await verifyNext())) { await sleep(3000); continue; }
    if ((await resultsNext()) || (await readFacebookTurn())) { await rescore(); continue; }
    return;
  }
}

async function sendNext(): Promise<boolean> {
  const next = (await due((c) => !!c && usesBrowser(c)))[0];
  if (!next) return false;
  const { p } = next;
  const c = next.c!;
  if (!(await lastCheck(p, await withGoal(p, c)))) return true;
  if (activeMode(await getSettings()) === 'practice') { await practice(p, c); return true; }
  const started = Date.now();
  let clicked = false;
  try {
    const r = await publish(c, p.text, async () => (clicked = await claim(p)));
    p.submittedAt = (await db.posts.get(p.id))?.submittedAt ?? started;
    if (r.state === 'sent') await db.posts.update(p.id, { state: 'uncertain', verifyAt: Date.now() + 20_000, message: 'Sent. Looking for it on the page.' });
    else if (r.state === 'pending') { await db.posts.update(p.id, { state: 'pending_approval', verifyAt: Date.now() + 2 * HOUR, message: 'Waiting for a group admin.' }); await log('info', `“${c.name}” will show the post after an admin approves it.`); }
    else if (r.state === 'unknown') await db.posts.update(p.id, { state: 'uncertain', verifyAt: Date.now() + MIN, message: 'Facebook did not confirm the post. Checking.' });
    else if (r.state === 'failed') {
      if (r.message.startsWith('Paused') || (await db.posts.get(p.id))?.state === 'waiting_review') return true;
      await failed(p, c, r.message, !!r.channel, r.clicked);
    }
  } catch (e) {
    if (clicked) await db.posts.update(p.id, { state: 'uncertain', verifyAt: Date.now() + MIN, message: 'Interrupted while posting. Checking whether it went out.' });
    else if (e instanceof Stopped || e instanceof Paused) throw e;
    // Nothing was sent, for example because the window was closed: try again shortly.
    // Never in a tight loop: two minutes apart, three times at most.
    else if (p.verifyCount >= 2) await failed(p, c, (e as Error).message, false);
    else { await db.posts.update(p.id, { dueAt: Date.now() + 2 * MIN, verifyCount: p.verifyCount + 1, message: 'Interrupted before sending. Trying again in two minutes.' }); await log('warn', `Posting to “${c.name}” was interrupted before sending. ${(e as Error).message}`); }
  } finally { await countVisit((await getSettings()).reading, started); }
  return true;
}

async function verifyNext(): Promise<boolean> {
  const now = Date.now();
  const channels = new Map((await db.channels.toArray()).filter(usesBrowser).map((c) => [c.id, c]));
  const p = (await db.posts.where('state').anyOf('uncertain', 'pending_approval').toArray()).find((x) => x.verifyAt <= now && channels.has(x.channelId));
  if (!p) return false;
  const c = channels.get(p.channelId)!;
  const { reading } = await getSettings();
  try {
    const { posts } = await visit(pageOf(c), { ...reading, screens: [2, 3] }, () => false);
    const hit = findPost(p, posts);
    if (hit) await sent(p, c, { link: hit.url, externalId: hit.externalId });
    else if (c.type === 'group' && (await pendingInGroup(c, p.text.replace(/\s+/g, ' ').slice(0, 40)))) await db.posts.update(p.id, { state: 'pending_approval', verifyAt: now + 3 * HOUR, message: 'Waiting for a group admin.' });
    else if (p.state === 'pending_approval' && !posts.length) {
      // Nothing could be read, so nothing is known.
      const n = p.verifyCount + 1;
      await db.posts.update(p.id, n < 5 ? { verifyCount: n, verifyAt: now + n * HOUR } : { state: 'needs_attention', message: 'Autopost could not see whether the group accepted this post. Look at the group.' });
    } else if (p.state === 'pending_approval') {
      await db.posts.update(p.id, { state: 'rejected', message: 'It no longer waits for approval and is not in the group. The admin probably did not accept it.' });
      await log('warn', `“${c.name}” did not accept a post.`);
    } else await verified(p, c, undefined);
  } catch (e) {
    if (e instanceof Stopped || e instanceof Paused) throw e;
    await verified(p, c, undefined);
  } finally { await countVisit(reading, now); }
  return true;
}

/** Reads the results of all due posts of one channel in a single visit. */
async function resultsNext(): Promise<boolean> {
  const { reading } = await getSettings();
  const now = Date.now();
  if (readingRest(await getState(), reading, now)) return false;
  const channels = new Map((await db.channels.toArray()).filter(usesBrowser).map((c) => [c.id, c]));
  const waiting = (await db.posts.where('state').equals('published').toArray()).filter((p) => p.resultAt && p.resultAt <= now && channels.has(p.channelId)).sort((a, b) => a.resultAt - b.resultAt);
  if (!waiting.length) return false;
  const c = channels.get(waiting[0].channelId)!;
  try {
    const { posts } = await visit(pageOf(c), { ...reading, screens: [3, 6] }, () => false);
    for (const p of waiting.filter((x) => x.channelId === c.id)) {
      const hit = findPost(p, posts);
      if (hit) await saveResult(p, hit.engagement);
      // Too far down the page: that reading is left out.
      else await db.posts.update(p.id, { resultStep: p.resultStep + 1, resultAt: p.resultStep + 1 < STEPS.length ? p.publishedAt + STEPS[p.resultStep + 1] * HOUR : 0 });
    }
  } catch (e) {
    if (e instanceof Stopped || e instanceof Paused) throw e;
    for (const p of waiting.filter((x) => x.channelId === c.id)) await db.posts.update(p.id, { resultAt: now + HOUR });
  } finally { await countVisit(reading, now); }
  return true;
}

/* ---------- Care: reviews that got old, stories taken back, silence ---------- */

let cleanedAt = 0;
async function care() {
  const now = Date.now();
  await db.posts.where('state').equals('waiting_review').and((p) => now - p.dueAt > 6 * HOUR).modify({ state: 'expired', message: 'Nobody approved it in time.' });
  // Interrupted sends that nobody can look up: a webhook, or a channel that was removed.
  const known = new Map((await db.channels.toArray()).map((c) => [c.id, c]));
  await db.posts.where('state').anyOf('uncertain', 'pending_approval').and((p) => p.verifyAt <= now && (known.get(p.channelId)?.type ?? 'webhook') === 'webhook')
    .modify((p) => { p.state = 'needs_attention'; p.message = known.has(p.channelId) ? 'Sending was interrupted. Check whether the webhook received this post.' : 'The channel was removed before this post could be confirmed.'; });
  for (const p of await db.posts.where('state').equals('published').and((x) => now - x.publishedAt < DAY && !x.message).toArray()) {
    const sources = new Map((await db.sources.toArray()).map((s) => [s.id, s]));
    const taken = (await db.items.where('topicId').equals(p.topicId).toArray()).find((i) => i.firstSeenAt > p.publishedAt && ['official', 'major', 'normal'].includes(sources.get(i.sourceId)?.trust ?? '') && DENIAL.test(`${i.title} ${i.text}`));
    if (!taken) continue;
    const message = `A source may have taken this story back: “${taken.title || taken.text.slice(0, 80)}”. Check your post.`;
    await db.posts.update(p.id, { message });
    await db.topics.update(p.topicId, { ignored: true });
    await log('bad', message);
    await notify(`false:${p.id}`, 'Check a post', message);
  }
  if (now - cleanedAt < HOUR) return;
  cleanedAt = now;
  await cleanUp((await getSettings()).keepDays, now);
  const channels = (await db.channels.toArray()).filter((c) => c.enabled && now - c.createdAt > 2 * DAY);
  const last = Math.max(0, ...(await db.posts.where('publishedAt').above(0).toArray()).map((p) => p.publishedAt));
  if (channels.length && now - last > DAY) await notify('silent', 'No post for 24 hours', 'Open Autopost to see why.');
}
