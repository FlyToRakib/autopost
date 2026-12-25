import type { Reading } from './settings';
import type { Channel } from './types';

export type Range = [number, number];
export const PACES: Record<'careful' | 'balanced' | 'fast', { gap: Range; limit: number }> = {
  careful: { gap: [8, 15], limit: 100 },
  balanced: { gap: [4, 8], limit: 200 },
  fast: { gap: [2, 4], limit: 400 },
};
export const VISIT_SEC = 75;
export const POST_SEC = 90;
/** Rest after a visit, whatever the pace. */
export const REST_SEC = 20;

export const between = ([a, b]: Range, random = Math.random) => a + random() * (Math.max(a, b) - a);

export function gapOf(r: Reading): Range {
  const g: Range = r.pace === 'custom' ? [r.minGap, r.maxGap] : PACES[r.pace].gap;
  const min = Math.max(1, g[0] || 1);
  return [min, Math.max(min, g[1] || min)];
}
export const limitOf = (r: Reading) => (r.pace === 'custom' ? r.limit : PACES[r.pace].limit);

export const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
/** Length of a daily window in minutes. Equal ends mean all day; an earlier end passes midnight. */
export function windowMinutes(from: string, to: string) {
  const d = minutes(to) - minutes(from);
  return d > 0 ? d : d + 1440;
}

/** Same small number for the same day, so the day's random start does not move on every check. */
function dayNoise(day: Date, salt: number) {
  const n = Math.sin((day.getFullYear() * 372 + day.getMonth() * 31 + day.getDate()) * 12.9898 + salt * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

/** The window that holds `now`, or the next one. Times are local. */
export function windowAt(w: { from: string; to: string; days: number[] }, now: number, jitterMin = 0): { start: number; end: number; open: boolean } | null {
  const allDay = w.from === w.to;
  const base = new Date(now);
  for (let i = -1; i <= 7; i++) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    if (!w.days.includes(day.getDay())) continue;
    let start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes(w.from)).getTime();
    let end = start + windowMinutes(w.from, w.to) * 60_000;
    if (!allDay) {
      start += dayNoise(day, 1) * jitterMin * 60_000;
      end -= dayNoise(day, 2) * jitterMin * 60_000;
    }
    if (end <= now) continue;
    return { start, end, open: start <= now };
  }
  return null;
}

export interface Forecast { gap: number; visits: number; everyMin: number; risk: 1 | 2 | 3 | 4; limited: boolean }
/** What a reading speed means in practice. The same numbers are shown to the user. */
export function forecast(r: Reading, facebookSources: number, browserPosts = 0): Forecast {
  const [a, b] = gapOf(r);
  const gap = Math.max((a + b) / 2, (VISIT_SEC + REST_SEC) / 60);
  let day = windowMinutes(r.from, r.to);
  if (r.breaks) {
    const every = (r.breakEvery[0] + r.breakEvery[1]) / 2;
    day *= (every * gap) / (every * gap + (r.breakMin[0] + r.breakMin[1]) / 2);
  }
  const possible = Math.round(day / gap);
  const limit = limitOf(r);
  const visits = facebookSources ? (limit ? Math.min(limit, possible) : possible) : 0;
  const load = visits + browserPosts * 3;
  return {
    gap, visits, limited: visits < possible && facebookSources > 0,
    everyMin: visits ? Math.round((windowMinutes(r.from, r.to) / visits) * facebookSources) : 0,
    risk: load > 500 ? 4 : load > 250 ? 3 : load > 100 ? 2 : 1,
  };
}
/** Share of the reading day that Facebook work uses (0 to 1 or more). */
export const capacity = (visits: number, browserPosts: number, r: Reading) =>
  (visits * VISIT_SEC + browserPosts * POST_SEC) / (windowMinutes(r.from, r.to) * 60);

type Slots = Pick<Channel, 'postsPerDay' | 'when' | 'times' | 'from' | 'to' | 'days' | 'gapMin' | 'gapMax' | 'busyFrom' | 'busyTo' | 'slowStartDays' | 'createdAt'>;

/** Posts allowed today: a new channel grows to its number over the slow-start days. */
export function targetToday(c: Pick<Channel, 'postsPerDay' | 'slowStartDays' | 'createdAt'>, now: number) {
  const age = Math.floor((now - c.createdAt) / 86_400_000);
  if (c.slowStartDays <= 0 || age >= c.slowStartDays) return c.postsPerDay;
  return Math.max(1, Math.round((c.postsPerDay * (age + 1)) / (c.slowStartDays + 1)));
}
export const averageGap = (c: Slots, target = c.postsPerDay) => windowMinutes(c.from, c.to) / Math.max(1, target);

const inHours = (from: string, to: string, at: number) => {
  if (!from || !to || from === to) return false;
  const d = new Date(at);
  const m = d.getHours() * 60 + d.getMinutes();
  const a = minutes(from);
  const b = minutes(to);
  return a < b ? m >= a && m < b : m >= a || m < b;
};

/** When the next post may go out. `last` is the previous post or slot, 0 for a new channel. */
export function nextSlot(c: Slots, last: number, now: number, random = Math.random): number | null {
  if (c.when === 'new') {
    // Ready as soon as the short gap after the last post is over.
    const at = Math.max(now, last + Math.max(5, c.gapMin ? between([c.gapMin, Math.max(c.gapMin, c.gapMax)], random) : 15) * 60_000);
    const w = windowAt(c, at);
    return w && Math.max(at, w.start);
  }
  if (c.when === 'fixed') {
    const base = new Date(now);
    for (let i = 0; i <= 7; i++) {
      const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
      if (!c.days.includes(day.getDay())) continue;
      const next = c.times.map((t) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes(t)).getTime())
        .filter((t) => t > Math.max(now, last)).sort((a, b) => a - b)[0];
      if (next) return next;
    }
    return null;
  }
  const avg = averageGap(c, targetToday(c, now));
  const spread: Range = c.when === 'even' ? [0.95, 1.05] : c.when === 'random' ? [0.3, 1.7] : [0.6, 1.4];
  let gap = c.gapMin > 0 ? between([c.gapMin, Math.max(c.gapMin, c.gapMax)], random) : avg * between(spread, random);
  if (c.gapMin <= 0 && inHours(c.busyFrom, c.busyTo, Math.max(now, last))) gap *= 0.6;
  gap = Math.max(2, gap);
  // A new channel starts soon, not after a full gap.
  const wanted = last ? last + gap * 60_000 : now + Math.min(gap, 5) * 60_000;
  const at = Math.max(now, wanted);
  const w = windowAt(c, at);
  if (!w) return null;
  return w.open ? at : w.start + between([0, Math.min(gap, 20)], random) * 60_000;
}
