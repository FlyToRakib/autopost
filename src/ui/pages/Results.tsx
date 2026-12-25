import { useState } from 'react';
import { db, DAY } from '@/lib/db';
import { featuresOf } from '@/lib/learn';
import { weigh } from '@/lib/trends';
import type { Post } from '@/lib/types';
import { number, useLive } from '../data';
import { Card, Empty, Loading, Page } from '../kit';
import { PostModal } from '../Post';

const total = (p: Post) => (p.results.length ? weigh(p.results.at(-1)!) : 0);
const W = 720;
const H = 200;
const L = 44;

function Line({ points }: { points: { at: number; value: number; posts: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const raw = Math.max(4, ...points.map((p) => p.value));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(raw / 4))).find((x) => x * 4 >= raw)!;
  const max = step * 4;
  const x = (i: number) => L + (i * (W - L - 12)) / Math.max(1, points.length - 1);
  const y = (v: number) => 12 + (H - 40) * (1 - v / max);
  const date = (at: number) => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const h = hover === null ? null : points[hover];
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Average engagement for each post, by day. Highest ${number(Math.round(raw))}.`}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(points.length - 1, Math.round((((e.clientX - r.left) / r.width) * W - L) / ((W - L - 12) / Math.max(1, points.length - 1)))))); }} onMouseLeave={() => setHover(null)}>
        {[0, 2, 4].map((n) => <g key={n}><line x1={L} x2={W - 12} y1={y(n * step)} y2={y(n * step)} stroke="var(--line)" /><text x={L - 8} y={y(n * step) + 4} textAnchor="end" fontSize="12" fill="var(--mute)">{number(n * step)}</text></g>)}
        {points.map((p, i) => (i % Math.ceil(points.length / 6) === 0 ? <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="12" fill="var(--mute)">{date(p.at)}</text> : null))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={12} y2={H - 28} stroke="var(--mute)" strokeWidth="1" />}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {(hover ?? points.length - 1) >= 0 && <circle cx={x(hover ?? points.length - 1)} cy={y(points[hover ?? points.length - 1].value)} r="4.5" fill="var(--accent)" stroke="var(--panel)" strokeWidth="2" />}
      </svg>
      {h && <div className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-line bg-panel px-3 py-2 text-xs shadow-md" style={{ left: `${Math.min(88, Math.max(14, (x(hover!) / W) * 100))}%` }}><p className="font-semibold">{number(Math.round(h.value))} for each post</p><p className="text-mute">{date(h.at)} · {h.posts} post{h.posts === 1 ? '' : 's'}</p></div>}
    </div>
  );
}

export function Results() {
  const [open, setOpen] = useState('');
  const [channel, setChannel] = useState('');
  const d = useLive(async () => ({ posts: await db.posts.where('publishedAt').above(Date.now() - 30 * DAY).toArray(), channels: await db.channels.toArray() }));
  if (!d) return <Loading rows={5} />;
  const posts = d.posts.filter((p) => p.state === 'published' && p.results.length && (!channel || p.channelId === channel));
  const byDay = Map.groupBy(posts, (p) => new Date(p.publishedAt).setHours(0, 0, 0, 0));
  const points = [...byDay].sort((a, b) => a[0] - b[0]).map(([at, l]) => ({ at, posts: l.length, value: l.reduce((n, p) => n + total(p), 0) / l.length }));
  const usual = posts.reduce((n, p) => n + total(p), 0) / Math.max(1, posts.length);
  const groups = new Map<string, number[]>();
  for (const p of posts) for (const f of featuresOf(p)) groups.set(f, [...(groups.get(f) ?? []), total(p)]);
  for (const p of posts) { const f = `goal: ${p.goalName ?? 'Normal posts'}`; groups.set(f, [...(groups.get(f) ?? []), total(p)]); }
  const best = (kind: string) => [...groups].filter(([k]) => k.startsWith(`${kind}: `)).map(([k, v]) => ({ name: k.slice(kind.length + 2), n: v.length, ratio: v.reduce((a, b) => a + b, 0) / v.length / Math.max(1, usual) })).sort((a, b) => b.ratio - a.ratio).slice(0, 5);
  return (
    <Page title="Results" lead="What works for your readers in the last 30 days." action={d.channels.length > 1 ? <select aria-label="Channel" className="input-s" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="">All channels</option>{d.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : undefined}>
      {!posts.length ? <Card><Empty title="No results yet">Autopost reads likes, comments and shares 1, 6, 24 and 72 hours after each post, and learns from them.</Empty></Card> : (
        <>
          <Card title="Engagement for each post">
            {points.length > 1 ? <Line points={points} /> : <p className="text-mute">The line appears after two days with posts.</p>}
            <p className="mt-2 text-xs text-mute">Likes + comments × 4 + shares × 5, as an average for the day.</p>
            <details className="mt-2"><summary className="inline-block rounded-md text-xs font-medium text-mute underline">Show as table</summary><table className="mt-2 w-full max-w-md text-left text-xs"><thead><tr className="text-mute"><th className="py-1 font-medium">Day</th><th className="font-medium">Posts</th><th className="font-medium">Average</th></tr></thead><tbody>{points.map((p) => <tr key={p.at} className="border-t border-line tabular-nums"><td className="py-1">{new Date(p.at).toLocaleDateString()}</td><td>{p.posts}</td><td>{number(Math.round(p.value))}</td></tr>)}</tbody></table></details>
          </Card>
          <div className="grid gap-4 sm:grid-cols-2">
            {([['topic', 'Best topics'], ['emotion', 'Best emotions'], ['angle', 'Best kinds of post'], ['time', 'Best time of day'], ...(posts.some((p) => p.goalName) ? [['goal', 'Goals compared'] as const] : [])] as const).map(([k, title]) => (
              <Card key={k} title={title}>
                {best(k).length ? <ul className="grid gap-2">{best(k).map((b) => <li key={b.name} className="flex justify-between gap-3"><span><span className="capitalize">{b.name}</span> <span className="text-xs text-mute">({b.n} post{b.n === 1 ? '' : 's'})</span></span><span className="tabular-nums">{b.ratio >= 1 ? '+' : ''}{Math.round((b.ratio - 1) * 100)}%</span></li>)}</ul> : <p className="text-mute">Not known yet.</p>}
              </Card>
            ))}
          </div>
          <p className="text-xs text-mute">Percent is against your average post. The AI starts to use a result after 8 posts of that kind.</p>
          <Card title="Best posts" flush><div className="divide-y divide-line">{[...posts].sort((a, b) => total(b) - total(a)).slice(0, 5).map((p) => <button key={p.id} type="button" onClick={() => setOpen(p.id)} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-soft"><span className="min-w-0 flex-1 truncate">{p.topicLabel}</span><span className="font-semibold tabular-nums">{number(total(p))}</span></button>)}</div></Card>
        </>
      )}
      {open && <PostModal id={open} onClose={() => setOpen('')} />}
    </Page>
  );
}
