import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { call } from '@/lib/actions';
import { db, DAY } from '@/lib/db';
import { titleOf } from '@/lib/trends';
import type { Signals, Topic } from '@/lib/types';
import { ago, number, STAGE, useLive } from '../data';
import { Badge, Button, Card, Empty, Field, Loading, Modal, Page, toast, useJob } from '../kit';
import { PostModal } from '../Post';
import type { Go } from '../App';

const WHY: Record<keyof Signals, string> = { speed: 'How fast people react', spread: 'How many sources report it', discussion: 'Comments and shares', fresh: 'How new it is', search: 'People search for it', acceleration: 'Growing faster now' };

/** Choose a channel and write a post now, for one topic or for the best one. */
export function WriteNow({ topic, onClose, onDone }: { topic?: Topic; onClose: () => void; onDone: (id: string) => void }) {
  const channels = useLive(() => db.channels.toArray());
  const goals = useLive(() => db.goals.toArray()) ?? [];
  const [goal, setGoal] = useState('');
  const [id, setId] = useState('');
  const { busy, error, go } = useJob();
  const chosen = id || channels?.[0]?.id || '';
  return (
    <Modal title={topic ? `Post about “${topic.label}”` : 'Write a post now'} onClose={onClose}>
      {channels && !channels.length ? <p>Add a channel first. It is the place where posts go.</p> : (
        <div className="grid gap-4">
          {goals.length > 0 && <Field label="For"><select className="input" value={goal} onChange={(e) => setGoal(e.target.value)}><option value="">A normal post</option>{goals.map((g) => <option key={g.id} value={g.id}>The goal “{g.name}”, to {channels?.find((c) => c.id === g.channelId)?.name}</option>)}</select></Field>}
          {!goal && <Field label="Where"><select className="input" value={chosen} onChange={(e) => setId(e.target.value)}>{channels?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
          <p className="text-mute">{topic ? 'Autopost writes and checks the post.' : 'Autopost chooses the best topic, writes the post and checks it.'} It then goes out in your current mode. This can take a few minutes.</p>
          {error && <p role="alert" className="text-bad">{error}</p>}
          <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button kind="main" busy={!!busy} disabled={!chosen} onClick={() => void go('write', async () => onDone((await call('postNow', { channelId: chosen, topicId: topic?.id, goalId: goal || undefined })).id), true)}>{busy ? 'Writing…' : 'Write it'}</Button></div>
        </div>
      )}
    </Modal>
  );
}

function Details({ t }: { t: Topic }) {
  const d = useLive(async () => {
    const all = await db.sources.toArray();
    const kept = new Set(all.filter((s) => s.goalOnly).map((s) => s.id));
    return { items: (await db.items.where('topicId').equals(t.id).toArray()).filter((i) => !kept.has(i.sourceId)), sources: new Map(all.map((s) => [s.id, s.name])) };
  }, [t.id]);
  if (!d) return <Loading rows={2} />;
  return (
    <div className="grid gap-5 border-t border-line px-5 py-4 md:grid-cols-2">
      <div>
        <h3 className="mb-2 font-semibold">Why this score</h3>
        <dl className="grid gap-2">
          {(Object.keys(WHY) as (keyof Signals)[]).map((k) => {
            const v = t.signals[k];
            return <div key={k} className="grid grid-cols-[1fr_7rem] items-center gap-3"><dt className="text-mute">{WHY[k]}</dt><dd>{v === null ? <span className="text-xs text-mute">{k === 'search' ? 'Not a top search' : 'Not known yet'}</span> : <span className="block h-1.5 rounded-full bg-mute/20" role="img" aria-label={`${Math.round(v * 100)} of 100`}><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(v * 100)}%` }} /></span>}</dd></div>;
          })}
        </dl>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Who reports it</h3>
        <ul className="grid gap-2">
          {d.items.slice(0, 6).map((i) => <li key={i.id}><a href={i.url} target="_blank" rel="noreferrer" className="line-clamp-2 hover:underline">{titleOf(i)}</a><span className="text-xs text-mute">{i.url.includes('news.google.com') && i.author ? i.author : d.sources.get(i.sourceId) ?? 'Removed source'} · {ago(i.publishedAt ?? i.firstSeenAt)}{i.engagement.likes !== undefined && ` · ${number(i.engagement.likes)} likes`}</span></li>)}
        </ul>
        {d.items.length > 6 && <p className="mt-2 text-xs text-mute">and {d.items.length - 6} more</p>}
      </div>
    </div>
  );
}

export function Trends({ go }: { go: Go }) {
  const [find, setFind] = useState('');
  const [open, setOpen] = useState('');
  const [write, setWrite] = useState<Topic | null>(null);
  const [post, setPost] = useState('');
  const [shown, setShown] = useState(30);
  const list = useLive(() => db.topics.orderBy('score').reverse().filter((t) => !t.hidden && t.lastSeen > Date.now() - 2 * DAY).toArray());
  const found = list?.filter((t) => !t.ignored && (!find || t.label.toLowerCase().includes(find.toLowerCase())));
  const ignore = async (t: Topic) => { await db.topics.update(t.id, { ignored: true }); toast('Autopost will not post about this', () => void db.topics.update(t.id, { ignored: false })); };
  return (
    <Page title="Trends" lead="What people are talking about in your sources, strongest first.">
      {!found ? <Loading rows={6} /> : !list!.length ? <Card><Empty title="No topics yet" action={<Button kind="main" onClick={() => go('sources')}>See sources</Button>}>Topics appear a few minutes after your sources are read.</Empty></Card> : (
        <>
          <input type="search" aria-label="Find a topic" placeholder="Find a topic" className="input max-w-sm" value={find} onChange={(e) => setFind(e.target.value)} />
          <div className="card divide-y divide-line">
            {found.slice(0, shown).map((t) => (
              <div key={t.id}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                  <span className="w-9 text-lg font-semibold tabular-nums" title="Score out of 100">{t.score}</span>
                  <button type="button" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? '' : t.id)} className="flex min-w-0 flex-1 basis-60 items-center gap-2 rounded-md text-left">
                    <span className="min-w-0"><span className="block font-medium">{t.label}</span><span className="text-xs text-mute">{t.voices} source{t.voices === 1 ? '' : 's'} · started {ago(t.firstSeen)}{t.flags.length ? ` · sensitive: ${t.flags.join(', ')}` : ''}</span></span>
                    <ChevronDown size={16} className={`shrink-0 text-mute transition-transform duration-150 ${open === t.id ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                  <Badge tone={STAGE[t.stage][0]}>{STAGE[t.stage][1]}</Badge>
                  <div className="flex gap-2"><Button onClick={() => setWrite(t)}>Post this</Button><Button kind="ghost" onClick={() => void ignore(t)}>Ignore</Button></div>
                </div>
                {open === t.id && <Details t={t} />}
              </div>
            ))}
            {!found.length && <Empty title="No topic matches" />}
          </div>
          {found.length > shown && <Button className="justify-self-center" onClick={() => setShown(shown + 30)}>Show more</Button>}
        </>
      )}
      {write && <WriteNow topic={write} onClose={() => setWrite(null)} onDone={(id) => { setWrite(null); setPost(id); }} />}
      {post && <PostModal id={post} onClose={() => setPost('')} />}
    </Page>
  );
}
