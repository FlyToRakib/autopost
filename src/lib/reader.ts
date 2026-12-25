import { db, HOUR, log, MIN } from './db';
import { flagsOf } from './guard';
import { stopFacebook, visit, Stopped, Paused, facebookOpen } from './facebook';
import { between, gapOf, limitOf, REST_SEC, windowAt } from './pace';
import { getSettings, getState, saveState, type Reading, type State } from './settings';
import { KINDS } from './sources';
import { collectFeed, get, parseTrends } from './sources/feeds';
import * as page from './sources/page';
import { sleep } from './async';
import { paced, type Paced } from './goals';
import { clean, tokensOf } from './text';
import { assign, itemTokens, learnNormal, measured, score, weigh, WINDOW } from './trends';
import { openLane, run, withWindow } from './window';
import type { Collected, Item, Snapshot, Source, Topic } from './types';

/* ---------- Collecting ---------- */

async function readWebsite(url: string): Promise<Collected[]> {
  // Most news sites have a feed; it is lighter and has exact dates.
  try { const feed = await collectFeed(url); if (feed.length) return feed; } catch { /* Read the page itself. */ }
  return withWindow(async () => {
    const tabId = await openLane('web', url);
    await sleep(2000);
    if (await run(tabId, page.readWall) === 'blocked') throw new Error('The site shows a security check, so it was not read.');
    const items = await run(tabId, page.readWebsite);
    if (!items?.length) throw new Error('No headlines were found on this page. Try the address of its news feed.');
    return items;
  });
}

export async function collect(s: Source, reading: Reading): Promise<Collected[]> {
  if (s.kind === 'trends') {
    return parseTrends(await get(s.url)).map((t) => ({
      externalId: t.query.toLowerCase(), url: `https://trends.google.com/#${encodeURIComponent(t.query)}`, title: t.query, text: t.news.join('\n'), author: '', publishedAt: null, images: [], engagement: {},
    }));
  }
  if (s.kind === 'website') return readWebsite(s.url);
  if (s.kind !== 'facebook') return collectFeed(s.url);
  const known = new Set((await db.items.where('sourceId').equals(s.id).primaryKeys()).map((k) => k.slice(s.id.length + 1)));
  const { posts, identity } = await visit(s.url, reading, (id) => known.has(id));
  if (identity?.name && s.health === 'new') await db.sources.update(s.id, { name: identity.name.slice(0, 80), ...(identity.kind && s.place !== 'group' && { place: identity.kind }) });
  return posts;
}

/** Saves new posts, new counts of known ones, and learns what is normal for the source. */
export async function store(s: Source, found: Collected[], now = Date.now()): Promise<number> {
  const recent = found.filter((c) => (c.title || c.text) && (!c.publishedAt || (now - c.publishedAt < WINDOW && c.publishedAt < now + HOUR))).slice(0, 60);
  let added = 0;
  const fresh: Item[] = [];
  const normal = { normal: s.normal, normalSamples: s.normalSamples };
  await db.transaction('rw', db.items, db.snapshots, async () => {
    for (const c of recent) {
      const id = `${s.id}|${c.externalId}`;
      const old = await db.items.get(id);
      const text = clean(c.text).slice(0, 4000);
      const item: Item = old
        ? { ...old, title: clean(c.title), text: text.length >= old.text.length ? text : old.text, lastSeenAt: now, engagement: { ...old.engagement, ...c.engagement }, publishedAt: old.publishedAt ?? c.publishedAt }
        : { ...c, id, sourceId: s.id, title: clean(c.title).slice(0, 300), text, firstSeenAt: now, lastSeenAt: now, topicId: null, tokens: [], images: c.images.slice(0, 3) };
      if (!old) { item.tokens = itemTokens(item); fresh.push(item); added++; }
      await db.items.put(item);
      if (measured(c.engagement)) {
        const e = item.engagement;
        await db.snapshots.add({ itemId: id, at: now, total: weigh(e), likes: e.likes ?? 0, comments: e.comments ?? 0, shares: e.shares ?? 0 });
        // A post old enough to have shown its level, counted once.
        const age = (now - (item.publishedAt ?? item.firstSeenAt)) / HOUR;
        if (!old && age >= 1) Object.assign(normal, learnNormal(normal, weigh(e) / age));
      }
    }
  });
  await db.sources.update(s.id, normal);
  if (s.kind !== 'trends') await placeInTopics(fresh, now);
  return added;
}

async function placeInTopics(fresh: Item[], now: number) {
  if (!fresh.length) return;
  await db.transaction('rw', db.items, db.topics, async () => {
    const [topics, recent] = await Promise.all([db.topics.where('lastSeen').above(now - WINDOW).toArray(), db.items.where('lastSeenAt').above(now - WINDOW).toArray()]);
    const changed = assign(fresh, topics, recent.filter((i) => i.url.indexOf('https://trends.google.com/#') !== 0), now);
    for (const t of changed) t.flags = [...new Set([...t.flags, ...flagsOf(fresh.filter((i) => i.topicId === t.id).map((i) => `${i.title} ${i.text.slice(0, 600)}`).join(' '))])];
    await db.items.bulkPut(fresh);
    await db.topics.bulkPut(changed);
  });
}

/** When topics were scored last: what is newer than this has just arrived. */
let scoredAt = 0;
/** Scores every topic of the last two days again. No AI, no cost. */
export async function rescore(now = Date.now()): Promise<Topic[]> {
  const since = scoredAt || now - 5 * MIN;
  scoredAt = now;
  const [topics, sources, items, snaps] = await Promise.all([
    db.topics.where('lastSeen').above(now - WINDOW).toArray(), db.sources.toArray(),
    db.items.where('lastSeenAt').above(now - WINDOW).toArray(), db.snapshots.where('at').above(now - WINDOW).toArray(),
  ]);
  const trendIds = new Set(sources.filter((s) => s.kind === 'trends').map((s) => s.id));
  const searches = items.filter((i) => trendIds.has(i.sourceId) && now - i.lastSeenAt < 12 * HOUR).map((i) => tokensOf(i.title)).filter((q) => q.length);
  const byTopic = Map.groupBy(items.filter((i) => i.topicId), (i) => i.topicId!);
  const byItem = Map.groupBy(snaps, (s: Snapshot) => s.itemId);
  const all = new Map(sources.map((s) => [s.id, s]));
  const scored = topics.filter((t) => byTopic.has(t.id)).map((t) => {
    // Sources kept for one goal do not make a trend.
    const every = byTopic.get(t.id)!;
    const open = every.filter((i) => !all.get(i.sourceId)?.goalOnly);
    const r = score(t, { items: open.length ? open : every, snaps: byItem, sources: all, searches, trendsOn: searches.length > 0, now });
    return { ...r, hidden: !open.length, sourceIds: [...new Set(every.map((i) => i.sourceId))] };
  });
  // Only the measured fields are written, so a name given by the AI meanwhile is not lost.
  await db.transaction('rw', db.topics, async () => {
    for (const t of scored) await db.topics.update(t.id, { score: t.score, peakScore: t.peakScore, stage: t.stage, signals: t.signals, voices: t.voices, sourceIds: t.sourceIds, hidden: t.hidden });
  });
  // A goal that waits for something new from these sources looks now, not at its next turn. Its gap after the last post still holds.
  const fresh = new Set(items.filter((i) => i.firstSeenAt > since).map((i) => i.sourceId));
  if (fresh.size) await db.goals.filter((g) => g.enabled && g.when === 'new' && g.scope === 'some' && g.sourceIds.some((id) => fresh.has(id))).modify({ nextSlotAt: 0 });
  return scored;
}

const hostOf = (u: string) => new URL(u).hostname;
/** A short wait before the next address: longer when it is the same site. */
export const politeWait = (a: Source, b?: Source) => (b ? sleep(between(hostOf(a.url) === hostOf(b.url) ? [2500, 6000] : [500, 1500])) : Promise.resolve());

async function done(source: Source, r: { added: number; found: number } | Error) {
  const now = Date.now();
  const [s] = paced([source], await db.goals.toArray());
  const every = Math.max(KINDS[s.kind].fastest, s.everyMin || KINDS[s.kind].everyMin) * MIN;
  if (r instanceof Error && /error 429/.test(r.message)) {
    // The site asks to slow down: rest every source on it. This is not a fault of the source.
    const until = now + 30 * MIN * between([1, 1.3]);
    const host = hostOf(s.url);
    const message = `${host} asked to slow down. Reading it again in about 30 minutes.`;
    await db.sources.filter((x) => hostOf(x.url) === host).modify((x) => { x.nextAt = Math.max(x.nextAt, until); });
    await db.sources.update(s.id, { message });
    await log('info', message);
  } else if (r instanceof Error) {
    const failures = s.failures + 1;
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    await db.sources.update(s.id, {
      ...(offline ? {} : { failures }), lastReadAt: now, message: r.message, health: failures >= 3 && !offline ? 'problem' : s.health,
      nextAt: now + (failures >= 3 ? 24 * HOUR : Math.max(every, 10 * MIN * 3 ** (failures - 1))),
    });
    if (failures === 3) await log('warn', `“${s.name}” could not be read three times: ${r.message} Trying again once a day.`);
  } else {
    await db.sources.update(s.id, { failures: 0, health: 'ok', message: '', lastReadAt: now, lastFound: r.found, nextAt: now + (s.kind === 'facebook' && !s.everyMin ? 0 : every * between([0.9, 1.1])) });
    if (r.added) await log('info', `Read “${s.name}”: ${r.added} new.`);
  }
}
export async function readSource(s: Source): Promise<void> {
  const { reading } = await getSettings();
  try {
    const found = await collect(s, reading);
    if (s.kind === 'facebook' && !found.length) throw new Error('The page opened, but no posts could be read. It may be private, empty, or not available to your account.');
    await done(s, { added: await store((await db.sources.get(s.id)) ?? s, found), found: found.length });
  } catch (e) {
    if (e instanceof Stopped || e instanceof Paused) throw e;
    await done(s, e as Error);
  }
}

/* ---------- News feeds and websites: no login, own pace ---------- */

export async function readFeeds(): Promise<boolean> {
  const now = Date.now();
  const due = (await db.sources.where('nextAt').belowOrEqual(now).toArray()).filter((s) => s.enabled && s.kind !== 'facebook').sort((a, b) => a.nextAt - b.nextAt);
  for (const [i, s] of due.entries()) {
    if ((await getSettings()).paused) return false;
    // Another source on this site may have been told to slow down a moment ago.
    if (((await db.sources.get(s.id))?.nextAt ?? Infinity) > Date.now()) continue;
    await readSource(s);
    await politeWait(s, due[i + 1]);
  }
  return due.length > 0;
}

/* ---------- Facebook: one by one ---------- */

/** The source whose turn it is: own timing first, then the one that waited longest, a little shuffled. */
export function turn(list: Paced[], hot: Set<string>, now: number, random = Math.random): Source | null {
  const open = list.filter((s) => s.enabled && s.kind === 'facebook' && s.nextAt <= now);
  const early = (s: Paced) => !!s.everyMin || (!!s.within && now - s.lastReadAt >= s.within * MIN);
  const own = open.filter(early).sort((a, b) => a.nextAt - b.nextAt)[0];
  // Turns alternate, so a source with a short time of its own never keeps the others waiting for ever.
  const latest = list.reduce<Paced | null>((a, s) => (s.kind === 'facebook' && s.lastReadAt > (a?.lastReadAt ?? 0) ? s : a), null);
  if (own && !((latest?.everyMin || latest?.within) && open.some((s) => !early(s)))) return own;
  const wait = (s: Source) => (s.lastReadAt ? now - s.lastReadAt : 1e12) * (s.important ? 1.8 : 1) * (hot.has(s.id) ? 2 : 1) * (0.9 + random() * 0.2);
  return open.filter((s) => !own || !early(s)).map((s) => ({ s, w: wait(s) })).sort((a, b) => b.w - a.w)[0]?.s ?? null;
}

/** Why Facebook is not being read right now, or '' when a visit may start. */
export function readingRest(st: State, r: Reading, now: number): string {
  const w = windowAt(r, now, r.jitterMin);
  if (!w?.open) return 'Outside reading hours';
  if (st.breakUntil > now) return 'Short break';
  if (limitOf(r) && st.visitsToday >= limitOf(r)) return 'Daily visits used';
  if (st.nextVisitAt > now) return 'Waiting for the next turn';
  return '';
}
/** Every visit counts, whatever it was for, and is followed by a rest. */
export async function countVisit(r: Reading, startedAt: number) {
  const now = Date.now();
  await saveState((st) => {
    const left = (st.visitsUntilBreak || Math.round(between(r.breakEvery))) - 1;
    return {
      visitsToday: st.visitsToday + 1,
      nextVisitAt: Math.max(now + REST_SEC * 1000 * between([1, 1.5]), startedAt + between(gapOf(r)) * MIN),
      visitsUntilBreak: left <= 0 ? Math.round(between(r.breakEvery)) : left,
      ...(r.breaks && left <= 0 && { breakUntil: now + between(r.breakMin) * MIN }),
    };
  });
}

export async function readFacebookTurn(): Promise<boolean> {
  const { reading, paused } = await getSettings();
  const now = Date.now();
  if (paused || !(await facebookOpen(now)) || readingRest(await getState(), reading, now)) return false;
  const list = paced(await db.sources.where('kind').equals('facebook').toArray(), await db.goals.toArray());
  const breaking = await db.topics.where('score').aboveOrEqual(85).toArray();
  const hot = new Set(breaking.length ? list.filter((s) => s.use === 'facts' && s.normalSamples > 5).map((s) => s.id) : []);
  const s = turn(list, hot, now);
  if (!s) return false;
  try { await readSource(s); } finally { await countVisit(reading, now); }
  return true;
}
export { stopFacebook };
