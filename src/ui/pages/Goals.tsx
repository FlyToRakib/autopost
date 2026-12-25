import { Pencil, Plus, Sparkles, Target, Trash2 } from 'lucide-react';
import { useRef, useState, type RefObject } from 'react';
import { call } from '@/lib/actions';
import { db, deleteGoal } from '@/lib/db';
import { newGoal, saveGoal } from '@/lib/goals';
import { averageGap, targetToday } from '@/lib/pace';
import { DEFAULT_STYLE, type Settings } from '@/lib/settings';
import { KINDS } from '@/lib/sources';
import { CATEGORIES, type Channel, type Goal, type Post, type Source } from '@/lib/types';
import { ago, DONE, KIND, span, useLive, whenOf, within } from '../data';
import { Badge, Box, Button, Card, Chips, Confirm, Effect, Empty, Field, Loading, Modal, More, Page, Problem, Radios, SwitchRow, toast, Toggle, useJob, useNow, Words } from '../kit';
import { PostBody, PostModal } from '../Post';
import { StyleForm } from '../StyleForm';
import type { Go } from '../App';
import { AddSource, DayPicker, SourceIcon } from './Sources';

type Start = { title: string; help: string; goal: Partial<Goal>; style?: Partial<Goal['style']>; politics?: boolean };
const SHORT = { minWords: 15, maxWords: 50 };
const WITTY = 'Witty, light and friendly, like the funniest person at the tea stall.';
/** Ready beginnings. Everything in them can be changed. */
const STARTS: Start[] = [
  { title: 'Political humour', help: 'Finds political stories in all sources and makes light jokes about decisions and events.', politics: true, style: { ...SHORT, voice: WITTY }, goal: { name: 'Political humour', kind: 'funny', categories: ['politics'], idea: 'Light political humour that makes people of every side smile. Joke about decisions and events, never about a person’s looks, family or faith.' } },
  { title: 'Funny posts from one source', help: 'Watches the sources you choose and makes a funny post from each good new story.', style: { ...SHORT, voice: WITTY }, goal: { name: 'Funny posts', kind: 'funny', scope: 'some', pick: 'new', when: 'new', everyMin: 30, postsPerDay: 5, idea: 'A short joke about the new story that anybody can understand.' } },
  { title: 'Predictions', help: 'Takes a trending story and makes a playful guess about what happens next.', style: { minWords: 25, maxWords: 70 }, goal: { name: 'Predictions', kind: 'prediction', idea: 'A bold but friendly guess about what happens next, and a question that makes people share their own guess.' } },
  { title: 'Questions for discussion', help: 'Turns trending stories into one real question that people want to answer.', style: { minWords: 20, maxWords: 60, angles: ['question'] }, goal: { name: 'Questions', idea: 'One honest question that people can answer from their own life.' } },
  { title: 'Every good story from one source', help: 'Rewrites each good new story of the sources you choose in your own style.', goal: { name: 'Stories from my source', scope: 'some', pick: 'new', when: 'new', everyMin: 30, postsPerDay: 5 } },
  { title: 'Start empty', help: 'Choose everything yourself.', goal: {} },
];

/** One line that says what a goal does. */
export function describe(g: Goal, sources: Source[], channel?: Channel) {
  const about = [...g.categories, ...g.style.topics].join(', ');
  const names = sources.filter((x) => g.sourceIds.includes(x.id)).map((x) => x.name);
  const from = g.scope === 'all' ? 'all sources' : names.length ? (names.length > 2 ? `${names.length} sources` : names.join(' and ')) : 'no source';
  return `${KIND[g.kind]} from ${g.pick === 'new' ? 'new' : 'trending'} stories${about ? ` about ${about}` : ''}, read from ${from}, to ${channel?.name ?? 'no channel'}`;
}
const usable = (g: Goal, sources: Source[]) => sources.filter((x) => x.enabled && x.kind !== 'trends' && (g.scope === 'all' ? !x.goalOnly : g.sourceIds.includes(x.id)));
/** What stops this goal from posting, in words the user can act on. */
export function trouble(g: Goal, sources: Source[], channel?: Channel): string {
  const read = usable(g, sources);
  if (!channel) return 'Choose a channel for this goal.';
  if (!read.length) return g.scope === 'some' ? 'Its sources are off or deleted. Choose at least one source.' : 'No source is on. Add one on the Sources page.';
  if (!channel.enabled) return `The channel “${channel.name}” is off, so nothing is posted.`;
  return '';
}

function SourcePicker({ s, list, g, set }: { s: Settings; list: Source[]; g: Goal; set: (p: Partial<Goal>) => void }) {
  const [add, setAdd] = useState(false);
  const [find, setFind] = useState('');
  const real = list.filter((x) => x.kind !== 'trends');
  const shown = real.filter((x) => !find || x.name.toLowerCase().includes(find.toLowerCase()));
  const chosen = real.filter((x) => g.sourceIds.includes(x.id));
  return (
    <div className="grid gap-3">
      {real.length > 8 && <input type="search" aria-label="Find a source" placeholder="Find a source" className="input" value={find} onChange={(e) => setFind(e.target.value)} />}
      <div role="group" aria-label="Sources" className="grid max-h-60 gap-1 overflow-y-auto rounded-lg border border-line p-2">
        {shown.map((x) => (
          <label key={x.id} className="flex min-h-10 items-center gap-3 rounded-md px-2 hover:bg-soft">
            <input type="checkbox" className="size-4 accent-(--accent)" checked={g.sourceIds.includes(x.id)} onChange={(e) => set({ sourceIds: e.target.checked ? [...g.sourceIds, x.id] : g.sourceIds.filter((i) => i !== x.id) })} />
            <SourceIcon kind={x.kind} /><span className="min-w-0 flex-1 truncate">{x.name}</span><span className="text-xs text-mute">{x.enabled ? (x.use === 'trends' ? 'ideas only' : KINDS[x.kind].label) : 'Off'}</span>
          </label>
        ))}
        {!shown.length && <p className="px-2 py-3 text-mute">{real.length ? 'No source matches.' : 'You have no source yet.'}</p>}
      </div>
      {add ? <div className="rounded-lg border border-line p-4"><AddSource s={s} onDone={(x) => { if (x) set({ sourceIds: [...g.sourceIds, x.id] }); setAdd(false); }} /></div> : <Button icon={Plus} className="justify-self-start" onClick={() => setAdd(true)}>Add a new source</Button>}
      {chosen.length > 0 && chosen.every((x) => x.use === 'trends') && <p className="text-xs text-warn">Private groups and profiles only give ideas. A post is written when another source reports the same story.</p>}
    </div>
  );
}

function GoalForm({ s, start, isNew, sources, channels, dirty, onClose }: { dirty: RefObject<boolean>; s: Settings; start: Goal; isNew: boolean; sources: Source[]; channels: Channel[]; onClose: () => void }) {
  const [g, setG] = useState(start);
  const set = (p: Partial<Goal>) => { dirty.current = true; setG((x) => ({ ...x, ...p })); };
  const style = (p: Partial<Goal['style']>) => { dirty.current = true; setG((x) => ({ ...x, style: { ...x.style, ...p } })); };
  const channel = channels.find((c) => c.id === g.channelId);
  const chosen = sources.filter((x) => g.sourceIds.includes(x.id));
  const [only, setOnly] = useState<boolean | null>(null);
  const [normal, setNormal] = useState<boolean | null>(null);
  const [samples, setSamples] = useState<Post[]>([]);
  const { busy, error, go, setError } = useJob();
  const missing = !g.name.trim() ? 'Give the goal a name.' : !channel ? 'Choose where to post.' : g.scope === 'some' && !chosen.length ? 'Choose at least one source.' : '';
  const today = channel ? targetToday({ ...channel, postsPerDay: g.postsPerDay }, Date.now()) : g.postsPerDay;
  const gap = g.gapMin > 0 ? (g.gapMin + Math.max(g.gapMin, g.gapMax)) / 2 : averageGap({ ...channel!, ...g, busyFrom: '', busyTo: '', slowStartDays: 0 });
  const save = () => go('save', async () => {
    if (missing) throw new Error(missing);
    if (g.scope === 'some' && only !== null) await db.sources.where('id').anyOf(g.sourceIds).modify({ goalOnly: only });
    if (normal !== null) await db.channels.update(g.channelId, { normalOff: !normal, nextSlotAt: 0 });
    await saveGoal({ ...g, name: g.name.trim(), idea: g.idea.trim() });
    toast(isNew ? `“${g.name.trim()}” is on` : 'Saved');
    if (only !== null) await call('rescore');
    void call('tick');
    onClose();
  }, true);
  const tryIt = () => go('try', async () => { if (g.scope === 'some' && !chosen.length) throw new Error('Choose at least one source first.'); setSamples([]); setSamples(await call('sample', { count: 1, goal: g })); }, true);
  return (
    <div className="grid gap-6">
      <div className="grid gap-4">
        <Field label="Name"><Box value={g.name} onSave={(name) => set({ name })} placeholder="For example: Political humour" /></Field>
        <Field label="What do you want?" help="In your own words. The AI follows this when it chooses a story and writes."><textarea className="input min-h-20" value={g.idea} onChange={(e) => set({ idea: e.target.value })} maxLength={600} placeholder="Make people smile about the news of the day." /></Field>
      </div>
      <section aria-label="Kind of post" className="grid gap-3">
        <h3 className="font-semibold">Kind of post</h3>
        <Radios label="Kind of post" value={g.kind} onChange={(kind) => { set({ kind }); if (kind === 'funny' && g.kind !== 'funny') style({ sensitive: { ...g.style.sensitive, politics: 'neutral' } }); }} options={[
          { value: 'normal', label: 'Normal', help: 'News in your style: questions, explanations, stories.' },
          { value: 'funny', label: 'Funny', help: 'A joke or meme in words. Never about deaths, crime, illness, courts or religion.' },
          { value: 'prediction', label: 'Prediction', help: 'A guess about what comes next. It always says that it is a guess.' },
        ]} />
        {g.kind === 'funny' && <SwitchRow title="Jokes about politics" help="Off: political stories are left out. On: it jokes about decisions and events, never about a party’s supporters." on={g.style.sensitive.politics === 'post'} onChange={(on) => style({ sensitive: { ...g.style.sensitive, politics: on ? 'post' : 'neutral' } })} />}
        {g.kind === 'funny' && g.categories.includes('politics') && g.style.sensitive.politics !== 'post' && <p className="text-xs text-warn">You chose politics below, but jokes about politics are off.</p>}
      </section>
      <section aria-label="Stories" className="grid gap-3">
        <h3 className="font-semibold">Where do the stories come from?</h3>
        <Radios label="Sources" value={g.scope} onChange={(scope) => set({ scope, minScore: scope === 'some' ? 0 : 35 })} options={[{ value: 'all', label: 'All my sources' }, { value: 'some', label: 'Only the sources I choose', help: 'Other sources still help to check the facts.' }]} />
        {g.scope === 'some' && <SourcePicker s={s} list={sources} g={g} set={set} />}
        {g.scope === 'some' && <SwitchRow title="Use these sources only for goals" help="They are not used for normal trending posts or shown in Trends." on={only ?? (chosen.length > 0 && chosen.every((x) => x.goalOnly))} onChange={setOnly} />}
        <Radios label="Which stories" value={g.pick} onChange={(pick) => set({ pick, when: pick === 'new' ? 'new' : g.when === 'new' ? 'ai' : g.when })} options={[{ value: 'trending', label: 'The strongest topics', help: 'What most people talk about now.' }, { value: 'new', label: 'Every good new story', help: 'The newest first, also when it is not trending.' }]} />
        <div><p className="mb-2 font-medium">Only about</p><Chips label="Only about" options={CATEGORIES.filter((c) => c !== 'other')} value={g.categories} onChange={(categories) => set({ categories })} /><p className="mt-1 text-xs text-mute">Choose nothing for any topic.</p></div>
        <Field label="Or about these words" help="Separate with commas, for example: cricket, metro rail."><Words value={g.style.topics} onSave={(topics) => style({ topics })} /></Field>
      </section>
      <section aria-label="Posting" className="grid gap-3">
        <h3 className="font-semibold">Where and when to post?</h3>
        <Field label="Post to"><select className="input" value={g.channelId} onChange={(e) => { set({ channelId: e.target.value }); setNormal(null); }}>{!channel && <option value="">Choose a channel</option>}{channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {channel && <SwitchRow title="Also keep the normal trending posts there" help={`Off: “${channel.name}” gets only posts from goals.`} on={normal ?? !channel.normalOff} onChange={setNormal} />}
        <div className="flex flex-wrap items-end gap-6">
          <Field label="Most posts a day"><Box type="number" label="Most posts a day" min={1} max={500} value={g.postsPerDay} onSave={(v) => set({ postsPerDay: Number(v) })} className="input-s w-24" /></Field>
          <Field label="When"><select className="input-s" value={g.when} onChange={(e) => set({ when: e.target.value as Goal['when'] })}><option value="ai">AI chooses</option><option value="new">When a new story appears</option><option value="even">Spread evenly</option><option value="random">Random times</option><option value="fixed">Fixed times</option></select></Field>
          {g.when !== 'fixed' && <div><p className="mb-1 font-medium">Posting hours</p><div className="flex items-center gap-2"><Box type="time" label="Post from" value={g.from} onSave={(from) => set({ from })} className="input-s" /> to <Box type="time" label="Post until" value={g.to} onSave={(to) => set({ to })} className="input-s" /></div></div>}
        </div>
        {g.when === 'fixed' && <Field label="Times" help="Separate with commas, for example 09:00, 20:00."><Box value={g.times.join(', ')} onSave={(v) => { const times = v.split(/[,\s]+/).filter((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t)).map((t) => t.padStart(5, '0')); if (times.length) set({ times: [...new Set(times)].sort() }); }} /></Field>}
        <Effect>{g.when === 'fixed' ? <>Up to <strong>{Math.min(g.times.length, g.postsPerDay)} a day</strong>, at {g.times.join(', ')}.</> : g.when === 'new' ? <>A post soon after a good new story appears, at most <strong>{g.postsPerDay} a day</strong>.</> : <>About one post every <strong>{span(gap)}</strong>.</>}{today < g.postsPerDay && <> This channel is new, so it starts slowly: <strong>{today} today</strong>.</>}</Effect>
      </section>
      <More title="Advanced: voice, approval, days, strength">
        <SwitchRow title="Ask me before each post" help="Each post of this goal waits for your OK, also in Autopilot." on={g.review} onChange={(review) => set({ review })} />
        <StyleForm v={g.style} onChange={style} goal={g.kind} />
        <div><p className="mb-1 font-medium">Days</p><DayPicker value={g.days} onChange={(days) => set({ days })} /></div>
        <div><p className="mb-1 font-medium">Minutes between posts of this goal</p><div className="flex items-center gap-2"><Box type="number" label="Shortest gap" min={0} max={1440} value={g.gapMin} onSave={(v) => set({ gapMin: Number(v), gapMax: Math.max(Number(v), g.gapMax) })} className="input-s w-20" /> to <Box type="number" label="Longest gap" min={0} max={1440} value={g.gapMax} onSave={(v) => set({ gapMax: Math.max(Number(v), g.gapMin) })} className="input-s w-20" /></div><p className="mt-1 text-xs text-mute">0 means it follows from posts per day.</p></div>
        {g.pick === 'trending' && <Field label={`Topic strength: ${g.minScore} of 100`} help={g.scope === 'some' ? 'Only stories with at least this score. Stories from a few sources score low, so 0 suits most goals: the strongest of them is taken.' : 'Only stories with at least this score. Higher means fewer, bigger stories.'}><input type="range" min={0} max={90} step={5} value={g.minScore} onChange={(e) => set({ minScore: Number(e.target.value) })} className="w-full max-w-sm accent-(--accent)" /></Field>}
        {g.scope === 'some' && <Field label="Read these sources at least every, minutes" help="0 keeps their normal time. The same source is never read twice for two goals."><Box type="number" min={0} max={1440} value={g.everyMin} onSave={(v) => set({ everyMin: Number(v) })} className="input-s w-24" /></Field>}
      </More>
      <section aria-label="Sample" className="grid gap-3 rounded-lg border border-line p-4">
        <div className="flex flex-wrap items-center gap-3"><Button icon={Sparkles} busy={busy === 'try'} disabled={!!busy} onClick={() => void tryIt()}>{busy === 'try' ? 'Writing…' : 'Try it'}</Button><p className="min-w-0 flex-1 basis-52 text-mute">{busy === 'try' ? 'Reading, choosing and writing. This can take a few minutes.' : 'Writes one post from today’s real stories. Nothing is published.'}</p></div>
        {samples.map((p) => <article key={p.id}><h4 className="mb-2 font-semibold">{p.topicLabel}</h4><PostBody p={p} brief /></article>)}
      </section>
      <Problem>{error}</Problem>
      <div className="sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-6 py-3">{missing && <p className="mr-auto text-xs text-mute max-sm:w-full">{missing}</p>}<Button onClick={onClose}>Cancel</Button><Button kind="main" busy={busy === 'save'} disabled={!!missing || !!busy} onClick={() => { setError(''); void save(); }}>{isNew ? 'Start this goal' : 'Save'}</Button></div>
    </div>
  );
}

export function Goals({ s, go }: { s: Settings; go: Go }) {
  const now = useNow();
  const [choose, setChoose] = useState(false);
  const [edit, setEdit] = useState<{ g: Goal; isNew: boolean } | null>(null);
  const [del, setDel] = useState<Goal | null>(null);
  const [open, setOpen] = useState('');
  const dirty = useRef(false);
  const { busy, go: run } = useJob();
  const d = useLive(async () => ({ goals: await db.goals.toArray(), sources: await db.sources.toArray(), channels: (await db.channels.toArray()).sort((a, b) => a.createdAt - b.createdAt), posts: await db.posts.filter((p) => !!p.goalId).toArray() }));
  if (!d) return <Loading rows={5} />;
  const begin = (t: Start) => {
    const style = { ...DEFAULT_STYLE, ...s.style, topics: [], ...t.style };
    setChoose(false);
    dirty.current = false;
    setEdit({ isNew: true, g: newGoal({ channelId: d.channels.length === 1 ? d.channels[0].id : '', ...(t.goal.scope === 'some' && { minScore: 0 }), ...t.goal, style: t.goal.kind === 'funny' ? { ...style, sensitive: { ...style.sensitive, politics: t.politics ? 'post' : 'neutral' } } : style }) });
  };
  const list = [...d.goals].sort((a, b) => a.createdAt - b.createdAt);
  const starts = <div className="grid gap-2 text-left sm:grid-cols-2">{STARTS.map((t) => <button key={t.title} type="button" onClick={() => begin(t)} className="flex flex-col justify-start rounded-lg border border-line p-3 text-left hover:border-accent hover:bg-soft"><span className="block font-medium">{t.title}</span><span className="block text-xs text-mute">{t.help}</span></button>)}</div>;
  return (
    <Page title="Goals" lead="Different kinds of posts, each with its own sources, style and channel." action={list.length > 0 && d.channels.length > 0 ? <Button kind="main" icon={Plus} onClick={() => setChoose(true)}>New goal</Button> : undefined}>
      {!d.channels.length ? <Card><Empty title="Add a channel first" action={<Button kind="main" onClick={() => go('channels')}>Go to Channels</Button>}>A goal needs a place to post.</Empty></Card>
        : !list.length ? <Card title="Choose a first goal"><p className="mb-4 text-mute">Set it up once and it runs by itself. Your normal trending posts continue without any goal.</p>{starts}</Card>
          : list.map((g) => {
            const channel = d.channels.find((c) => c.id === g.channelId);
            const problem = g.enabled ? trouble(g, d.sources, channel) : '';
            const mine = d.posts.filter((p) => p.goalId === g.id);
            const done = mine.filter((p) => DONE.includes(p.state)).sort((a, b) => whenOf(b) - whenOf(a));
            const next = mine.filter((p) => ['scheduled', 'waiting_review'].includes(p.state)).sort((a, b) => a.dueAt - b.dueAt)[0];
            const plan = !g.enabled ? 'Off' : problem ? '' : s.paused ? 'Autopost is paused' : next ? (next.state === 'waiting_review' ? 'A post waits for your OK' : `Next post ${within(next.dueAt, now)}`) : g.when === 'new' ? 'Watching for a new story' : g.nextSlotAt > now ? `Next post ${within(g.nextSlotAt, now).replace(/^in /, 'in about ')}` : 'Looking for a story';
            return (
              <section key={g.id} className="card p-5" aria-label={g.name}>
                <div className="flex items-center gap-3">
                  <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-soft text-accent"><Target size={16} /></span>
                  <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{g.name}</h2>
                  {g.review && <span className="max-sm:hidden"><Badge tone="mute">Asks first</Badge></span>}
                  <Toggle on={g.enabled} label={`Run ${g.name}`} onChange={(enabled) => void saveGoal({ ...g, enabled }).then(() => { toast(enabled ? `“${g.name}” is on` : `“${g.name}” is off`); if (enabled) void call('tick'); })} />
                </div>
                <p className="mt-3">{describe(g, d.sources, channel)}.</p>
                {problem ? <div className="mt-3"><Problem>{problem}</Problem></div> : <p className="mt-1 text-xs text-mute">{plan} · at most {g.postsPerDay} a day{done.length > 0 && <> · {done.length} post{done.length === 1 ? '' : 's'}, last {ago(whenOf(done[0]), now)}</>}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button icon={Pencil} onClick={() => { dirty.current = false; setEdit({ g, isNew: false }); }}>Change</Button>
                  <Button busy={busy === g.id} disabled={!!busy || !channel} onClick={() => void run(g.id, async () => setOpen((await call('postNow', { channelId: g.channelId, goalId: g.id })).id))}>{busy === g.id ? 'Writing…' : 'Write a post now'}</Button>
                  <Button kind="ghost" icon={Trash2} aria-label={`Delete ${g.name}`} title="Delete" className="ml-auto" onClick={() => setDel(g)} />
                </div>
              </section>
            );
          })}
      {choose && <Modal title="What kind of goal?" wide onClose={() => setChoose(false)}>{starts}</Modal>}
      {edit && <Modal title={edit.isNew ? 'New goal' : edit.g.name} wide unsaved={() => dirty.current} onClose={() => setEdit(null)}><GoalForm dirty={dirty} s={s} start={edit.g} isNew={edit.isNew} sources={d.sources} channels={d.channels} onClose={() => setEdit(null)} /></Modal>}
      {del && <Confirm title={`Delete “${del.name}”?`} text="Posts waiting for it are deleted. Published posts, sources and the channel stay." action="Delete" onYes={() => void deleteGoal(del.id)} onClose={() => setDel(null)} />}
      {open && <PostModal id={open} onClose={() => setOpen('')} />}
    </Page>
  );
}
