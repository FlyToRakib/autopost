import { db } from './db';
import { SERIOUS } from './guard';
import { ALL_DAYS, DEFAULT_STYLE } from './settings';
import { targetToday } from './pace';
import { KINDS } from './sources';
import type { Channel, Goal, PostKind, Source, Style, Topic } from './types';

/**
 * One piece of work for the engine: a channel with the settings of one goal, or of its normal posts.
 * `id` is always the channel's, so sending, health and results stay in one place.
 */
export type Job = Channel & { goal?: Goal | null };
export const jobOf = (c: Channel, goal: Goal | null): Job => (goal ? {
  ...c, goal, postsPerDay: goal.postsPerDay, when: goal.when, times: goal.times, from: goal.from, to: goal.to, days: goal.days, gapMin: goal.gapMin, gapMax: goal.gapMax,
  busyFrom: '', busyTo: '', minScore: goal.minScore, fill: false, breaking: false, style: goal.style, nextSlotAt: goal.nextSlotAt,
} : { ...c, goal: null });
export const keyOf = (j: Job) => j.goal?.id ?? j.id;
export const jobName = (j: Job) => (j.goal ? `${j.goal.name}” for “${j.name}` : j.name);

/** What should run now: normal posts of each channel (unless turned off) and its goals. */
export const jobsFrom = (channels: Channel[], goals: Goal[]): Job[] => channels.filter((c) => c.enabled).flatMap((c) => [
  ...(c.normalOff ? [] : [jobOf(c, null)]),
  ...goals.filter((g) => g.enabled && g.channelId === c.id).map((g) => jobOf(c, g)),
]);
export const allJobs = async () => jobsFrom(await db.channels.toArray(), (await db.goals.toArray()).sort((a, b) => a.createdAt - b.createdAt));
/** Posts planned for one day over all jobs, with each channel's own limit. */
export function plannedToday(jobs: Job[], now: number) {
  const day = new Date(now).getDay();
  const per = Map.groupBy(jobs.filter((j) => j.days.includes(day)), (j) => j.id);
  return [...per.values()].reduce((n, l) => n + Math.min(l[0].maxPerDay || Infinity, l.reduce((m, j) => m + targetToday(j, now), 0)), 0);
}

/* ---------- What a goal may use ---------- */

/** Areas where a joke or a guess hurts people or spreads false claims. */
const NO_PLAY = [...SERIOUS, 'religion', 'ethnic', 'disaster'];
const VOTE = /\b(?:elections?|vot(?:e|es|ing|ers?)|polls?)\b|নির্বাচন|ভোট/i;
/** Why this kind of post may not be about these areas, or ''. Holds for everyone, also when the user asks. */
export function unfit(kind: PostKind | undefined, t: Pick<Topic, 'flags' | 'category' | 'label'>, s: Style): string {
  if (!kind || kind === 'normal') return '';
  // The AI sometimes names the area only as the category.
  const areas = [...t.flags, t.category];
  const bad = areas.find((f) => NO_PLAY.includes(f));
  if (bad) return `${kind === 'funny' ? 'Jokes' : 'Guesses'} are never made about this area (${bad}).`;
  if (kind === 'prediction' && VOTE.test(t.label)) return 'Election results are never predicted.';
  if (kind === 'funny' && areas.includes('politics') && s.sensitive.politics !== 'post') return 'Jokes about politics are off for this goal.';
  return '';
}

const wanted = (g: Goal) => g.style.topics.map((w) => w.trim().toLowerCase()).filter(Boolean);
export const isNarrow = (g: Goal | null | undefined) => !!g && (g.categories.length > 0 || wanted(g).length > 0);
/** Words may be typed in another language than the news, so they are also compared with an English name. */
export const byWords = (g: Goal | null | undefined) => !!g && wanted(g).length > 0;
export const needsName = (g: Goal | null | undefined, t: Topic) => !t.labelled || (byWords(g) && t.english === undefined);
/** Is the topic one this goal is about? null = not known before the AI has named it. */
export function matches(g: Goal, t: Topic, words: (s: string) => string[]): boolean | null {
  if (!isNarrow(g)) return true;
  if (g.categories.some((c) => c === t.category || t.flags.includes(c))) return true;
  const label = `${t.label} ${t.english ?? ''}`.toLowerCase();
  if (wanted(g).some((w) => label.includes(w) || (words(w).length > 0 && words(w).every((x) => t.tokens[x])))) return true;
  return !needsName(g, t) ? false : null;
}

/** Sources with the shortest time that they or a goal ask for. `within`: takes its turn like the others, but waits no longer than this. */
export type Paced = Source & { within?: number };
export function paced(list: Source[], goals: Goal[]): Paced[] {
  const fast = new Map<string, number>();
  for (const g of goals) if (g.enabled && g.scope === 'some' && g.everyMin) for (const id of g.sourceIds) fast.set(id, Math.min(fast.get(id) ?? Infinity, g.everyMin));
  return list.map((s) => {
    const want = fast.get(s.id);
    if (!want) return s;
    const usual = s.everyMin || KINDS[s.kind].everyMin;
    return usual ? { ...s, everyMin: Math.min(usual, want) } : { ...s, within: want };
  });
}

/* ---------- New and changed goals ---------- */

/** Stories a goal has looked at and left out, so the AI is not asked about them again. */
const passedKey = (goalId: string) => `passed:${goalId}`;
export const passedBy = async (goalId: string) => ((await chrome.storage.session.get(passedKey(goalId)))[passedKey(goalId)] as string[] | undefined) ?? [];
export const passOver = async (goalId: string, ids: string[]) => chrome.storage.session.set({ [passedKey(goalId)]: [...new Set([...(await passedBy(goalId)), ...ids])].slice(-400) });

/** What a goal is about and where it posts. When this changes, posts written before no longer fit. */
export const contentOf = (g: Goal) => JSON.stringify([g.idea, g.kind, g.scope, g.sourceIds, g.pick, g.categories, g.style, g.channelId]);
/** Saves a new or changed goal and starts it fresh. Posts written for its old settings are removed. */
export async function saveGoal(g: Goal) {
  await db.transaction('rw', db.goals, db.posts, db.sources, async () => {
    const old = await db.goals.get(g.id);
    await db.goals.put({ ...g, nextSlotAt: 0 });
    if (old && contentOf(old) !== contentOf(g)) await db.posts.filter((p) => p.goalId === g.id && !p.manual && ['scheduled', 'waiting_review'].includes(p.state)).delete();
    // The shorter reading time starts now, not after the old one.
    if (g.enabled && g.scope === 'some' && g.everyMin && (!old || old.everyMin !== g.everyMin || contentOf(old) !== contentOf(g))) await db.sources.where('id').anyOf(g.sourceIds).modify((s) => { s.nextAt = Math.min(s.nextAt, Date.now()); });
  });
  await chrome.storage.session.remove(passedKey(g.id));
  await chrome.storage.session.remove(`picks:${g.id}`);
}

export function newGoal(p: Partial<Goal> = {}, now = Date.now()): Goal {
  return {
    id: `g_${crypto.randomUUID().slice(0, 12)}`, name: '', enabled: true, idea: '', kind: 'normal', scope: 'all', sourceIds: [], pick: 'trending', categories: [], style: DEFAULT_STYLE, channelId: '',
    review: false, everyMin: 0, postsPerDay: 2, when: 'ai', times: ['09:00', '20:00'], from: '08:00', to: '23:00', days: ALL_DAYS, gapMin: 0, gapMax: 0, minScore: 35, nextSlotAt: 0, createdAt: now, ...p,
  };
}
