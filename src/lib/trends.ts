import { similarity, tokensOf } from './text';
import type { Item, Signals, Snapshot, Source, Stage, Topic } from './types';

const HOUR = 3_600_000;
export const WINDOW = 48 * HOUR;
export const WEIGHTS = { speed: 30, spread: 25, discussion: 15, fresh: 15, search: 10, acceleration: 5 } as const;

/** Engagement as one number: a comment or share takes more effort than a like. */
export const weigh = (e: { likes?: number; comments?: number; shares?: number }) => (e.likes ?? 0) + 4 * (e.comments ?? 0) + 5 * (e.shares ?? 0);
export const measured = (e: Item['engagement']) => e.likes !== undefined || e.comments !== undefined || e.shares !== undefined;

const born = (i: Item) => i.publishedAt ?? i.firstSeenAt;

/** Rare words say more about a story than common ones. */
export function rarity(items: Item[]): (token: string) => number {
  const df = new Map<string, number>();
  for (const i of items) for (const t of i.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(items.length, 20);
  return (t) => Math.log(1 + n / (df.get(t) ?? 1));
}

/** How well an item fits a topic, 0 to 1. */
export function match(tokens: string[], topic: Record<string, number>, rare: (t: string) => number): { score: number; shared: number } {
  let common = 0;
  let a = 0;
  let b = 0;
  let shared = 0;
  const max = Math.max(1, ...Object.values(topic));
  for (const t of tokens) {
    const w = rare(t) ** 2;
    a += w;
    if (topic[t]) { common += w * (topic[t] / max); shared++; }
  }
  for (const [t, n] of Object.entries(topic)) b += (rare(t) * (n / max)) ** 2;
  return { score: a && b ? common / Math.sqrt(a * b) : 0, shared };
}

export const JOIN = 0.34;
const newTopic = (i: Item, now: number): Topic => ({
  id: `t_${crypto.randomUUID().slice(0, 12)}`, label: titleOf(i), labelled: false, category: '', flags: [],
  score: 0, peakScore: 0, stage: 'emerging', signals: { speed: null, spread: 0, discussion: null, fresh: 1, search: null, acceleration: null },
  itemIds: [], sourceIds: [], voices: 0, tokens: {}, firstSeen: born(i), lastSeen: now, ignored: false,
});
export const titleOf = (i: Pick<Item, 'title' | 'text'> & { author?: string }) => {
  // Google News adds the publisher at the end of a headline.
  const own = i.author && i.title.endsWith(` - ${i.author}`) ? i.title.slice(0, -i.author.length - 3) : i.title;
  const s = (own || i.text.split('\n').find((l) => l.trim().length > 12) || i.text).replace(/\s+/g, ' ').trim();
  return s.length > 90 ? `${s.slice(0, 88).replace(/\s+\S*$/, '')}…` : s;
};
export const itemTokens = (i: { title: string; text: string }) => tokensOf(`${i.title} ${i.text.slice(0, 500)}`);

/** Puts every item without a topic into the best matching one, or starts a new one. Returns changed topics. */
export function assign(fresh: Item[], topics: Topic[], recent: Item[], now: number): Topic[] {
  const rare = rarity(recent);
  const open = topics.filter((t) => now - t.lastSeen < WINDOW);
  const changed = new Set<Topic>();
  for (const i of [...fresh].sort((a, b) => born(a) - born(b))) {
    if (i.tokens.length < 2 || now - born(i) > WINDOW) continue;
    let best: Topic | null = null;
    let top = JOIN;
    for (const t of open) {
      const m = match(i.tokens, t.tokens, rare);
      if (m.shared >= 2 && m.score > top) { best = t; top = m.score; }
    }
    if (!best) { best = newTopic(i, now); open.push(best); }
    add(best, i, now);
    changed.add(best);
  }
  return [...changed];
}
function add(t: Topic, i: Item, now: number) {
  i.topicId = t.id;
  if (!t.itemIds.includes(i.id)) t.itemIds.push(i.id);
  for (const w of i.tokens) t.tokens[w] = (t.tokens[w] ?? 0) + 1;
  // Keep the words that describe the topic best, so it does not grow to match everything.
  const words = Object.entries(t.tokens);
  if (words.length > 60) t.tokens = Object.fromEntries(words.sort((a, b) => b[1] - a[1]).slice(0, 60));
  t.firstSeen = Math.min(t.firstSeen, born(i));
  t.lastSeen = now;
}
/** Joins `from` into `to` (two languages, one event). */
export function join(to: Topic, from: Topic, items: Item[], now: number) {
  for (const i of items) add(to, i, now);
  to.flags = [...new Set([...to.flags, ...from.flags])];
  to.firstSeen = Math.min(to.firstSeen, from.firstSeen);
}

/** Google News carries many publishers in one source. */
export const publisher = (i: Pick<Item, 'url' | 'author' | 'sourceId'>) => (i.url.includes('news.google.com') && i.author ? i.author : i.sourceId);

/** Independent reports. Ten Pages copying one agency text are one voice. */
export function voicesOf(items: Item[], trust: (sourceId: string) => boolean = () => true): number {
  const kept: { text: string; source: string }[] = [];
  for (const i of items) {
    if (!trust(i.sourceId)) continue;
    const text = `${i.title} ${i.text}`.slice(0, 600);
    if (kept.some((k) => k.source === publisher(i) || similarity(k.text, text) > 0.6)) continue;
    kept.push({ text, source: publisher(i) });
    if (kept.length >= 12) break;
  }
  return kept.length;
}

/** Engagement gained per hour for one item, from its last two readings, else since it was published. */
export function speedOf(i: Item, snaps: Snapshot[], now: number): { now: number; before: number | null } | null {
  if (!measured(i.engagement)) return null;
  const s = [...snaps].sort((a, b) => a.at - b.at);
  const last = s.at(-1);
  if (!last) return null;
  const from = (a: Snapshot, b: Snapshot) => Math.max(0, b.total - a.total) / Math.max(0.1, (b.at - a.at) / HOUR);
  const life = last.total / Math.max(0.5, (last.at - born(i)) / HOUR);
  if (s.length < 2 || last.at - s.at(-2)!.at < 5 * 60_000) return { now: life, before: null };
  // A post not growing any more slows down with time, even without a new reading.
  const stale = Math.max(1, (now - last.at) / (3 * HOUR));
  return { now: from(s.at(-2)!, last) / stale, before: s.length > 2 ? from(s.at(-3)!, s.at(-2)!) : life };
}

/** Learns what is normal for a source: a slow average of engagement per hour. */
export function learnNormal(src: Pick<Source, 'normal' | 'normalSamples'>, perHour: number): Pick<Source, 'normal' | 'normalSamples'> {
  const n = Math.min(src.normalSamples + 1, 60);
  return { normalSamples: src.normalSamples + 1, normal: src.normal + (perHour - src.normal) / n };
}

const squash = (ratio: number) => Math.max(0, Math.min(1, Math.log2(1 + ratio) / Math.log2(7)));

export interface ScoreInput { items: Item[]; snaps: Map<string, Snapshot[]>; sources: Map<string, Source>; searches: string[][]; trendsOn: boolean; now: number }
export function score(t: Topic, d: ScoreInput): Topic {
  const speeds = d.items.flatMap((i) => {
    const v = speedOf(i, d.snaps.get(i.id) ?? [], d.now);
    if (!v) return [];
    const src = d.sources.get(i.sourceId);
    // Before there is history, compare with a modest general level.
    const normal = src && src.normalSamples >= 5 ? Math.max(1, src.normal) : 150;
    return [{ ratio: v.now / normal, before: v.before === null ? null : v.before / normal, total: weigh(i.engagement), e: i.engagement }];
  }).sort((a, b) => b.ratio - a.ratio);
  const top = speeds.slice(0, 3);
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
  const ratio = mean(top.map((x) => x.ratio));
  const earlier = top.filter((x) => x.before !== null).map((x) => x.before!);
  const likes = speeds.reduce((n, x) => n + (x.e.likes ?? 0), 0);
  const talk = speeds.reduce((n, x) => n + (x.e.comments ?? 0) + (x.e.shares ?? 0), 0);
  const age = (d.now - Math.max(t.firstSeen, d.now - WINDOW)) / HOUR;
  t.voices = voicesOf(d.items);
  t.sourceIds = [...new Set(d.items.map((i) => i.sourceId))];
  // A signal that is not known is left out, so a story from news feeds is not marked down for having no likes.
  // Being a top search lifts a topic; not being one says nothing.
  const signals: Signals = {
    speed: speeds.length ? squash(ratio) : null,
    spread: Math.min(1, Math.log2(Math.max(1, t.voices)) / Math.log2(8)),
    discussion: likes + talk >= 20 ? Math.min(1, talk / (likes + talk) / 0.4) : null,
    fresh: 0.5 ** (age / 6),
    search: d.trendsOn ? (d.searches.some((q) => q.length > 0 && q.filter((w) => t.tokens[w]).length >= Math.min(2, q.length)) ? 1 : null) : null,
    acceleration: earlier.length ? Math.max(0, Math.min(1, ratio / Math.max(0.1, mean(earlier)) / 2)) : null,
  };
  let sum = 0;
  let weight = 0;
  for (const k of Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]) {
    const v = signals[k];
    if (v === null) continue;
    sum += v * WEIGHTS[k];
    weight += WEIGHTS[k];
  }
  t.signals = signals;
  t.score = Math.round((sum / weight) * 100);
  t.stage = stageOf(t, age, signals);
  t.peakScore = Math.max(t.score, t.peakScore);
  return t;
}
function stageOf(t: Topic, age: number, s: Signals): Stage {
  if (t.score < t.peakScore * 0.7 || age > 30) return 'fading';
  if (t.voices < 2 && age < 3 && t.score < 60) return 'emerging';
  if (s.acceleration !== null && s.acceleration < 0.35 && t.score > 50) return 'peak';
  return age > 14 ? 'peak' : 'rising';
}
