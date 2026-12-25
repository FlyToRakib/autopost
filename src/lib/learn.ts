import { db, HOUR } from './db';
import { weigh } from './trends';
import type { Post } from './types';

/** Hours after posting at which results are read. */
export const STEPS = [1, 6, 24, 72];
export const MIN_SAMPLES = 8;
const total = (r: Post['results'][number]) => weigh(r);

export const hourGroup = (at: number) => { const h = new Date(at).getHours(); return h < 6 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'late evening'; };
export const featuresOf = (p: Pick<Post, 'angle' | 'emotion' | 'category' | 'publishedAt'>) =>
  [`angle: ${p.angle}`, `emotion: ${p.emotion}`, `time: ${hourGroup(p.publishedAt)}`, ...(p.category ? [`topic: ${p.category}`] : [])];

export const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : 0; };

/** Saves a reading and compares it with the channel's usual result at the same age. */
export async function saveResult(p: Post, e: { likes?: number; comments?: number; shares?: number }, now = Date.now()) {
  const hours = STEPS[p.resultStep] ?? STEPS[STEPS.length - 1];
  const reading = { at: now, hours, likes: e.likes ?? 0, comments: e.comments ?? 0, shares: e.shares ?? 0 };
  const others = (await db.posts.where('channelId').equals(p.channelId).toArray())
    .filter((x) => x.id !== p.id && (x.goalId ?? '') === (p.goalId ?? '')).flatMap((x) => x.results.filter((r) => r.hours === hours).map(total)).slice(-40);
  const usual = median(others);
  const ratio = others.length >= 3 ? total(reading) / Math.max(1, usual) : null;
  const step = p.resultStep + 1;
  await db.posts.update(p.id, { results: [...p.results, reading], ratio: ratio ?? p.ratio, resultStep: step, resultAt: step < STEPS.length ? p.publishedAt + STEPS[step] * HOUR : 0 });
  if (hours === 24 && ratio !== null) await teach(p, ratio);
}

/** Older results slowly count less: each new one moves the average by at least 5%. */
async function teach(p: Post, ratio: number) {
  // Each goal learns from its own posts: what works for jokes says little about news.
  const owner = p.goalId || p.channelId;
  await db.transaction('rw', db.learnings, async () => {
    for (const feature of featuresOf(p)) {
      const key = `${owner}|${feature}`;
      const old = (await db.learnings.get(key)) ?? { key, channelId: owner, feature, value: 1, samples: 0 };
      const samples = old.samples + 1;
      await db.learnings.put({ ...old, samples, value: old.value + (Math.min(ratio, 5) - old.value) / Math.min(samples, 20) });
    }
  });
}

/** One line for the AI, for example "angle: question +60%; time: night -30%". */
export async function learnt(channelId: string): Promise<string> {
  const rows = (await db.learnings.where('channelId').equals(channelId).toArray()).filter((l) => l.samples >= MIN_SAMPLES && Math.abs(l.value - 1) >= 0.15);
  return rows.sort((a, b) => Math.abs(b.value - 1) - Math.abs(a.value - 1)).slice(0, 6).map((l) => `${l.feature} ${l.value > 1 ? '+' : ''}${Math.round((l.value - 1) * 100)}%`).join('; ');
}
