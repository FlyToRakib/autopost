import { AlertTriangle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { db, DAY } from '@/lib/db';
import { COUNTED } from '@/lib/engine';
import { isWeb, PROVIDERS, provider } from '@/ai/catalog';
import { resumeFacebook } from '@/lib/facebook';
import { jobName, jobsFrom, plannedToday, type Job } from '@/lib/goals';
import { targetToday } from '@/lib/pace';
import { activeMode, saveState, type Settings, type State } from '@/lib/settings';
import { call } from '@/lib/actions';
import { weigh } from '@/lib/trends';
import type { Channel, Goal, Post, Source } from '@/lib/types';
import { ago, clock, day, number, STAGE, useLive, within } from '../data';
import { Badge, Button, Card, Empty, Loading, Modal, useNow } from '../kit';
import { PostModal, PostRow, skip } from '../Post';
import type { Go } from '../App';
import { trouble } from './Goals';

/** The one most important thing that needs the user. */
function attention(s: Settings, st: State, channels: Channel[], posts: Post[], goals: Goal[], sources: Source[], go: Go): { text: string; action: ReactNode } | null {
  if (st.stopUntil === -1) return { text: `${st.stopReason} Open Facebook, solve it there, then continue.`, action: <><Button onClick={() => void chrome.tabs.create({ url: 'https://www.facebook.com/' })}>Open Facebook</Button><Button kind="main" onClick={() => void resumeFacebook().then(() => call('tick'))}>Continue</Button></> };
  if (st.stopUntil > Date.now()) return { text: `${st.stopReason} It continues by itself at ${clock(st.stopUntil)}.`, action: null };
  const resting = s.ai.order.filter((id) => (st.aiRest[id]?.until ?? 0) > Date.now());
  if (s.ai.order.length === 0) return { text: 'No AI is chosen, so no post can be written.', action: <Button kind="main" onClick={() => go('style')}>Choose an AI</Button> };
  if (resting.length) {
    const other = s.ai.order.find((id) => !resting.includes(id));
    const id = resting[0];
    const again = () => void saveState({ aiRest: {} }).then(() => call('tick'));
    return { text: `${st.aiRest[id].reason} ${other ? `Posts are using ${provider(other).name}.` : `Trying again at ${clock(st.aiRest[id].until)}.`}`, action: <>{isWeb(id) && <Button onClick={() => void chrome.tabs.create({ url: PROVIDERS.find((p) => p.id === id)!.newChat })}>Open {provider(id).name}</Button>}<Button kind="main" onClick={again}>Try again</Button></> };
  }
  const broken = channels.find((c) => c.health === 'problem');
  if (broken) return { text: `“${broken.name}” is turned off: ${broken.message}`, action: <Button kind="main" onClick={() => go('channels')}>Check channel</Button> };
  const n = posts.filter((p) => p.state === 'needs_attention').length;
  if (n) return { text: `${n === 1 ? 'One post needs' : `${n} posts need`} your attention.`, action: <Button kind="main" onClick={() => go('posts')}>See {n === 1 ? 'it' : 'them'}</Button> };
  const r = posts.filter((p) => p.state === 'waiting_review').length;
  if (r) return { text: `${r === 1 ? 'One post waits' : `${r} posts wait`} for your approval.`, action: <Button kind="main" onClick={() => go('posts')}>Review</Button> };
  const idle = goals.find((g) => g.enabled && channels.some((c) => c.id === g.channelId && c.enabled) && trouble(g, sources, channels.find((c) => c.id === g.channelId)));
  if (idle && sources.length) return { text: `The goal “${idle.name}” cannot post: ${trouble(idle, sources, channels.find((c) => c.id === idle.channelId))}`, action: <Button kind="main" onClick={() => go('goals')}>See goals</Button> };
  if (!channels.length) return { text: 'There is no place to post yet.', action: <Button kind="main" onClick={() => go('channels')}>Add a channel</Button> };
  return null;
}

const Stat = ({ name, value, note }: { name: string; value: string; note: string }) => (
  <div className="card p-5"><p className="text-mute">{name}</p><p className="text-2xl font-semibold tabular-nums">{value}</p><p className="text-xs text-mute">{note}</p></div>
);

export function Home({ s, st, go }: { s: Settings; st: State; go: Go }) {
  const now = useNow();
  const [open, setOpen] = useState('');
  const [log, setLog] = useState(false);
  const d = useLive(async () => {
    const [channels, posts, topics, sources] = await Promise.all([db.channels.toArray(), db.posts.orderBy('dueAt').reverse().limit(400).toArray(), db.topics.orderBy('score').reverse().filter((t) => !t.ignored && !t.hidden && t.lastSeen > Date.now() - 2 * DAY).limit(5).toArray(), db.sources.toArray()]);
    return { channels, posts, topics, sources, goals: await db.goals.toArray() };
  });
  if (!d) return <Loading rows={5} />;
  const { channels, posts, topics, sources, goals } = d;
  const name = (id: string) => channels.find((c) => c.id === id)?.name ?? 'Removed channel';
  const start = new Date(now).setHours(0, 0, 0, 0);
  const on = channels.filter((c) => c.enabled);
  const today = posts.filter((p) => p.dueAt >= start && p.dueAt < start + DAY && ['published', activeMode(s) === 'practice' ? 'practice' : '', 'uncertain', 'submitting', 'pending_approval'].includes(p.state)).length;
  const jobs = jobsFrom(channels, goals);
  const target = plannedToday(jobs, now);
  const ofJob = (p: Post, j: Job) => p.channelId === j.id && (p.goalId ?? '') === (j.goal?.id ?? '');
  const waiting = posts.filter((p) => ['scheduled', 'submitting'].includes(p.state)).sort((a, b) => a.dueAt - b.dueAt)[0];
  const slot = jobs.filter((c) => c.nextSlotAt > now - 60_000 && posts.filter((p) => ofJob(p, c) && COUNTED.includes(p.state) && (p.state !== 'practice' || activeMode(s) === 'practice') && p.dueAt >= start && p.dueAt < start + DAY).length < targetToday(c, now)).sort((a, b) => a.nextSlotAt - b.nextSlotAt)[0];
  const week = (a: number, b: number) => posts.filter((p) => p.publishedAt > a && p.publishedAt <= b).reduce((n, p) => n + (p.results.length ? weigh(p.results.at(-1)!) : 0), 0);
  const thisWeek = week(now - 7 * DAY, now);
  const lastWeek = week(now - 14 * DAY, now - 7 * DAY);
  const enabled = sources.filter((x) => x.enabled);
  const good = enabled.filter((x) => x.health !== 'problem').length;
  const latest = posts.filter((p) => ['published', 'practice'].includes(p.state)).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 4);
  const card = attention(s, st, channels, posts, goals, sources, go);
  const young = sources.length && now - Math.min(...sources.map((x) => x.createdAt)) < 3 * DAY;
  return (
    <div className="grid grid-cols-1 gap-4">
      <h1 className="sr-only">Home</h1>
      {card && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/50 bg-warn/10 px-5 py-3">
          <AlertTriangle size={18} className="shrink-0 text-warn" aria-hidden /><p className="min-w-0 flex-1 basis-60">{card.text}</p><div className="flex flex-wrap gap-2">{card.action}</div>
        </div>
      )}
      <section className="card p-5">
        {waiting ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0"><p className="text-mute">{waiting.state === 'submitting' ? 'Posting now' : `Next post ${within(waiting.dueAt, now)}`}</p><p className="text-lg font-semibold">{waiting.topicLabel}</p><p className="text-mute">{name(waiting.channelId)} · {waiting.goalName ?? <span className="capitalize">{waiting.angle}</span>} · {waiting.emotion}</p></div>
            <div className="flex gap-2"><Button onClick={() => setOpen(waiting.id)}>Preview</Button>{waiting.state === 'scheduled' && <Button onClick={() => void skip(waiting)}>Skip</Button>}</div>
          </div>
        ) : (
          <><p className="text-mute">Next post</p><p className="text-lg font-semibold">{s.paused ? 'Paused' : slot ? within(slot.nextSlotAt, now).replace(/^in /, 'In about ') : on.length ? (today >= target && target ? 'Done for today' : 'Waiting for a strong topic') : 'No channel is on'}</p>
            <p className="text-mute">{slot && !s.paused ? `${slot.goal ? `“${jobName(slot)}”` : slot.name}. The topic is chosen a few minutes before, so it is fresh.` : on.length ? 'Autopost keeps reading your sources.' : 'Add a channel to start posting.'}</p></>
        )}
      </section>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat name="Posts today" value={`${today} of ${target}`} note={on.length === 1 ? on[0].name : `${on.length} channels on`} />
        <Stat name="Engagement, 7 days" value={number(thisWeek)} note={lastWeek ? `${thisWeek >= lastWeek ? '▲' : '▼'} ${Math.abs(Math.round((thisWeek / lastWeek - 1) * 100))}% against the week before` : 'Likes, comments ×4, shares ×5'} />
        <Stat name="Sources working" value={`${good} of ${enabled.length}`} note={enabled.length ? `Last read ${ago(Math.max(0, ...enabled.map((x) => x.lastReadAt)) || now, now)}` : 'No source yet'} />
      </div>
      <Card title="Hot now" action={<Button kind="ghost" onClick={() => go('trends')}>See all</Button>}>
        {topics.length ? (
          <ol className="grid grid-cols-1 gap-1">
            {topics.map((t, i) => <li key={t.id} className="flex items-center gap-3 py-1.5"><span className="w-4 text-mute tabular-nums">{i + 1}</span><span className="min-w-0 flex-1 truncate">{t.label}</span><Badge tone={STAGE[t.stage][0]}>{STAGE[t.stage][1]}</Badge><span className="w-8 text-right font-semibold tabular-nums">{t.score}</span></li>)}
          </ol>
        ) : <Empty title="No topics yet">They appear a few minutes after the first sources are read.</Empty>}
        {!!young && !!topics.length && <p className="mt-3 text-xs text-mute">Learning what is normal for your sources. Better results after 3 days.</p>}
      </Card>
      <Card title="Latest posts" action={<Button kind="ghost" onClick={() => setLog(true)}>See activity</Button>} flush>
        {latest.length ? <div className="divide-y divide-line">{latest.map((p) => <PostRow key={p.id} p={p} channel={name(p.channelId)} onOpen={() => setOpen(p.id)} />)}</div> : <Empty title="Nothing posted yet">Your posts will show here.</Empty>}
      </Card>
      {open && <PostModal id={open} onClose={() => setOpen('')} />}
      {log && <ActivityLog onClose={() => setLog(false)} />}
    </div>
  );
}

const DOT = { info: 'bg-mute', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' };
function ActivityLog({ onClose }: { onClose: () => void }) {
  const list = useLive(() => db.activity.orderBy('at').reverse().limit(200).toArray());
  return (
    <Modal title="Activity" onClose={onClose} wide>
      {!list ? <Loading /> : !list.length ? <Empty title="Nothing happened yet" /> : (
        <ul className="grid gap-2">{list.map((a) => <li key={a.id} className="flex gap-3"><span className={`mt-2 size-2 shrink-0 rounded-full ${DOT[a.level]}`} aria-label={a.level === 'bad' ? 'Problem' : a.level === 'warn' ? 'Warning' : undefined} /><span className="w-32 shrink-0 text-mute tabular-nums">{day(a.at)} {clock(a.at)}</span><span className="min-w-0 break-words">{a.text}</span></li>)}</ul>
      )}
    </Modal>
  );
}
