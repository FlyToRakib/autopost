import { Globe, MoreVertical, Newspaper, Plus, RefreshCw, Rss, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { call } from '@/lib/actions';
import { db, deleteSource, HOUR } from '@/lib/db';
import { jobsFrom, plannedToday } from '@/lib/goals';
import { capacity, forecast, gapOf, PACES } from '@/lib/pace';
import { PACKS, type Pack } from '@/lib/packs';
import { ALL_DAYS, DEFAULTS, getSettings, saveSettings, type Reading, type Settings } from '@/lib/settings';
import { detect, KINDS, newSource, permissionFor } from '@/lib/sources';
import type { Collected, Source, SourceKind } from '@/lib/types';
import { ago, ask, change, changeSource, number, span, useLive } from '../data';
import { Badge, Box, Button, Card, Confirm, Effect, Empty, Field, Loading, Modal, More, Page, Problem, Radios, SwitchRow, Toggle, toast, useJob, useNow } from '../kit';

const ICON = { rss: Rss, news: Newspaper, website: Globe, trends: TrendingUp };
export const SourceIcon = ({ kind }: { kind: SourceKind }) => {
  const I = kind === 'facebook' ? null : ICON[kind];
  return <span aria-hidden className={`inline-flex size-8 shrink-0 items-center justify-center rounded-lg font-bold ${I ? 'bg-soft text-accent' : 'bg-[#1877f2] text-white'}`}>{I ? <I size={16} /> : 'f'}</span>;
};
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function DayPicker({ value, onChange }: { value: number[]; onChange: (d: number[]) => void }) {
  return <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5">{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={value.includes(i)} onClick={() => { const next = value.includes(i) ? value.filter((x) => x !== i) : [...value, i].sort(); if (next.length) onChange(next); }} className={`min-h-8 rounded-lg border px-2.5 text-xs ${value.includes(i) ? 'border-accent bg-soft font-medium' : 'border-line text-mute'}`}>{d}</button>)}</div>;
}
const RISK = { 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Very high' } as const;
export const Risk = ({ level }: { level: 1 | 2 | 3 | 4 }) => (
  <span className="inline-flex items-center gap-2" title="Our own guide, from the number of visits and posts a day. Facebook publishes no safe number.">Account risk <span className="inline-flex gap-0.5" aria-hidden>{[1, 2, 3, 4].map((i) => <span key={i} className={`h-3.5 w-1.5 rounded-sm ${i <= level ? (level > 2 ? 'bg-bad' : level === 2 ? 'bg-warn' : 'bg-good') : 'bg-mute/25'}`} />)}</span><strong>{RISK[level]}</strong></span>
);
const Pair = ({ label, value, onSave, min, max, unit }: { label: string; value: [number, number]; onSave: (v: [number, number]) => void; min: number; max: number; unit: string }) => (
  <div><p className="mb-1 font-medium">{label}</p><div className="flex items-center gap-2"><Box type="number" label={`${label}, from`} min={min} max={max} value={value[0]} onSave={(v) => onSave([Number(v), Math.max(Number(v), value[1])])} className="input-s w-20" /> to <Box type="number" label={`${label}, to`} min={min} max={max} value={value[1]} onSave={(v) => onSave([Math.min(Number(v), value[0]), Number(v)])} className="input-s w-20" /> {unit}</div></div>
);

export function ReadingSpeed({ s, facebook, posts }: { s: Settings; facebook: number; posts: number }) {
  const r = s.reading;
  const set = (p: Partial<Reading>) => void change({ reading: { ...r, ...p } });
  const f = forecast(r, facebook, posts);
  const load = capacity(f.visits, posts, r);
  const text = (k: 'careful' | 'balanced' | 'fast') => `Next source every ${PACES[k].gap[0]} to ${PACES[k].gap[1]} minutes`;
  return (
    <Card title="How often should Autopost read Facebook?">
      <Radios label="Reading speed" value={r.pace} onChange={(pace) => set({ pace })} options={[
        { value: 'careful', label: 'Careful', help: text('careful') },
        { value: 'balanced', label: 'Balanced', help: text('balanced'), tag: 'Recommended' },
        { value: 'fast', label: 'Fast', help: text('fast') },
        { value: 'custom', label: 'Custom', help: r.pace === 'custom' ? 'Your own time' : `Every ${r.minGap} to ${r.maxGap} minutes, or any time you set` },
      ]} />
      {r.pace === 'custom' && <div className="mt-3 flex flex-wrap items-center gap-2">Next source every <Box type="number" label="Shortest gap in minutes" min={1} max={600} value={r.minGap} onSave={(v) => set({ minGap: Number(v), maxGap: Math.max(Number(v), r.maxGap) })} className="input-s w-20" /> to <Box type="number" label="Longest gap in minutes" min={1} max={600} value={r.maxGap} onSave={(v) => set({ maxGap: Number(v), minGap: Math.min(Number(v), r.minGap) })} className="input-s w-20" /> minutes</div>}
      <div className="mt-4 grid gap-2">
        <Effect>{facebook ? <>With your {facebook} Facebook source{facebook > 1 ? 's' : ''}, each one is read about every <strong>{span(f.everyMin)}</strong>. About <strong>{number(f.visits)} visits a day</strong>{f.limited && ' (daily limit)'}.</> : 'You have no Facebook source yet. News feeds have their own timing and are read every few minutes.'}<span className="mt-1 block"><Risk level={f.risk} /></span></Effect>
        {gapOf(r)[0] < 2 && <p className="text-xs text-mute">One visit takes about 75 seconds, so the real gap can be a little longer than 1 minute.</p>}
        {load > 0.9 && <p role="alert" className="text-xs text-warn">Reading and posting need more time than the day has. Posts always go first; some sources will be read later.</p>}
      </div>
      <More title="Advanced: reading hours, breaks, scrolling, limit">
        <div><p className="mb-1 font-medium">Reading hours</p><div className="flex flex-wrap items-center gap-2"><Box type="time" label="Read from" value={r.from} onSave={(v) => set({ from: v })} className="input-s" /> to <Box type="time" label="Read until" value={r.to} onSave={(v) => set({ to: v })} className="input-s" /></div><p className="mt-1 text-xs text-mute">Same time twice means all day.</p></div>
        <div><p className="mb-1 font-medium">Days</p><DayPicker value={r.days} onChange={(days) => set({ days })} /></div>
        <Field label="Start and finish at a random time" help="Each day starts later and ends earlier by up to this many minutes."><Box type="number" min={0} max={180} value={r.jitterMin} onSave={(v) => set({ jitterMin: Number(v) })} className="input-s w-24" /></Field>
        <SwitchRow title="Take short breaks" help="Like a person who leaves the screen now and then." on={r.breaks} onChange={(breaks) => set({ breaks })} />
        {r.breaks && <div className="grid gap-4 sm:grid-cols-2"><Pair label="Break after" value={r.breakEvery} min={2} max={100} unit="visits" onSave={(breakEvery) => set({ breakEvery })} /><Pair label="Break for" value={r.breakMin} min={1} max={120} unit="minutes" onSave={(breakMin) => set({ breakMin })} /></div>}
        <div className="grid gap-4 sm:grid-cols-2"><Pair label="Wait before reading" value={r.settleSec} min={2} max={60} unit="seconds" onSave={(settleSec) => set({ settleSec })} /><Pair label="Pause between scrolls" value={r.scrollSec} min={1} max={60} unit="seconds" onSave={(scrollSec) => set({ scrollSec })} /><Pair label="Screens in one visit" value={r.screens} min={1} max={20} unit="screens" onSave={(screens) => set({ screens })} /></div>
        {r.pace === 'custom' && <Field label="Most Facebook visits a day" help="0 means no limit."><Box type="number" min={0} max={2000} value={r.limit} onSave={(v) => set({ limit: Number(v) })} className="input-s w-24" /></Field>}
        <Button className="justify-self-start" onClick={() => void change({ reading: DEFAULTS.reading })}>Use recommended values</Button>
      </More>
    </Card>
  );
}

/** One field: paste a link. The rest is found out. */
export function AddSource({ s, onDone }: { s: Settings; onDone?: (x?: Source) => void }) {
  const [text, setText] = useState('');
  const [seen, setSeen] = useState<{ d: ReturnType<typeof detect>; items: Collected[] } | null>(null);
  const { busy, error, go, setError } = useJob();
  const check = () => go('check', async () => {
    const d = detect(text, s.newsLanguage, s.country);
    if (await db.sources.where('kind').equals(d.kind).filter((x) => x.url === d.url).count()) throw new Error('You already added this source.');
    const p = permissionFor(d.url);
    if (p && !(await ask([p]))) throw new Error('Autopost needs your permission to read this site.');
    const r = await call('previewSource', { source: d });
    setSeen({ d: { ...d, name: r.name }, items: r.items });
  }, true);
  const add = async () => {
    const x = { ...newSource(seen!.d), nextAt: Date.now() + (seen!.d.kind === 'facebook' ? 60_000 : 0) };
    await db.sources.add(x);
    toast(`Added “${seen!.d.name}”`);
    setText('');
    setSeen(null);
    void call('tick');
    onDone?.(x);
  };
  return (
    <div className="grid gap-4">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void check(); }}>
        <Field label="Paste a link" help="A Facebook Page, group or profile, a news site or feed. Or type words to follow in the news."><input autoFocus className="input" value={text} placeholder="https://www.facebook.com/…" onChange={(e) => { setText(e.target.value); setSeen(null); setError(''); }} /></Field>
        <Problem>{error}</Problem>
        {!seen && <Button type="submit" kind="main" busy={!!busy} disabled={!text.trim()} className="justify-self-end">{busy ? 'Reading…' : 'Check link'}</Button>}
      </form>
      {seen && (
        <div className="grid gap-3 rounded-lg border border-line p-4">
          <div className="flex items-center gap-3"><SourceIcon kind={seen.d.kind} /><div className="min-w-0"><p className="truncate font-semibold">{seen.d.name}</p><p className="text-xs text-mute">{KINDS[seen.d.kind].label}{seen.d.place ? ` ${seen.d.place}` : ''}</p></div></div>
          <ul className="grid gap-1.5">{seen.items.slice(0, 3).map((i) => <li key={i.externalId} className="line-clamp-2 text-mute">{(i.title || i.text).replace(/\s+/g, ' ')}</li>)}</ul>
          {(seen.d.place === 'group' || seen.d.place === 'profile') && <p className="text-xs text-mute">Used only to see what people talk about. Autopost never quotes private posts.</p>}
          <Button kind="main" className="justify-self-end" onClick={() => void add()}>Add this source</Button>
        </div>
      )}
    </div>
  );
}
export async function addPack(p: Pack) {
  // One question for all its news sites. Without it, the sources that need no permission are still added.
  const sites = [...new Set(p.sources.flatMap((x) => permissionFor(x.url) ?? []))];
  const allowed = await ask(sites).catch(() => false);
  const have = new Set((await db.sources.toArray()).map((s) => s.url));
  const fresh = p.sources.filter((x) => !have.has(x.url) && (allowed || !permissionFor(x.url)));
  await db.sources.bulkAdd(fresh.map((x) => newSource(x)));
  return fresh.length;
}

function Edit({ x, onClose }: { x: Source; onClose: () => void }) {
  const [del, setDel] = useState(false);
  const s = useLive(() => db.sources.get(x.id), [x.id]) ?? x;
  if (del) return <Confirm title={`Delete “${s.name}”?`} text="Its saved posts are deleted too. Published posts stay." action="Delete" onYes={() => void deleteSource(s.id)} onClose={onClose} />;
  return (
    <Modal title={s.name} onClose={onClose}>
      <div className="grid gap-4">
        <Field label="Name"><Box value={s.name} onSave={(name) => name && void changeSource(s, { name })} /></Field>
        <Field label="Trust" help="Rumour sources can show a trend, but never prove a fact."><select className="input" value={s.trust} onChange={(e) => void changeSource(s, { trust: e.target.value as Source['trust'] })}><option value="official">Official</option><option value="major">Major news</option><option value="normal">Normal</option><option value="rumour">Rumour</option></select></Field>
        <Field label="Read every" help={s.kind === 'facebook' ? 'Empty (0) uses the shared reading speed.' : `Minutes. 0 uses the default, ${KINDS[s.kind].everyMin} minutes.`}><Box type="number" min={0} max={1440} value={s.everyMin} onSave={(v) => void changeSource(s, { everyMin: Number(v), nextAt: Date.now() })} className="input-s w-24" /></Field>
        {s.kind === 'facebook' && <SwitchRow title="Important" help="Read more often than the others." on={s.important} onChange={(important) => void changeSource(s, { important })} />}
        {s.kind !== 'trends' && s.place !== 'group' && s.place !== 'profile' && <SwitchRow title="Use its posts as facts" help="Off: only to see what is trending." on={s.use === 'facts'} onChange={(v) => void changeSource(s, { use: v ? 'facts' : 'trends' })} />}
        {s.kind !== 'trends' && <SwitchRow title="Only for goals" help="Goals that chose this source use it. Normal trending posts and Trends do not." on={!!s.goalOnly} onChange={(goalOnly) => void changeSource(s, { goalOnly }).then(() => call('rescore'))} />}
        <a href={s.url} target="_blank" rel="noreferrer" className="break-all text-xs text-mute underline">{s.url}</a>
        <div className="flex justify-between"><Button kind="danger" onClick={() => setDel(true)}>Delete</Button><Button kind="main" onClick={onClose}>Done</Button></div>
      </div>
    </Modal>
  );
}

export function Sources({ s }: { s: Settings }) {
  const now = useNow();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<Source | null>(null);
  const [busy, setBusy] = useState('');
  const { go } = useJob();
  const d = useLive(async () => ({ list: await db.sources.orderBy('id').toArray(), channels: await db.channels.toArray(), goals: await db.goals.toArray() }));
  if (!d) return <Loading rows={6} />;
  const list = [...d.list].sort((a, b) => a.createdAt - b.createdAt);
  const facebook = list.filter((x) => x.kind === 'facebook' && x.enabled).length;
  const posts = plannedToday(jobsFrom(d.channels.filter((c) => ['page', 'group', 'profile'].includes(c.type)).map((c) => ({ ...c, slowStartDays: 0, days: ALL_DAYS })), d.goals.map((g) => ({ ...g, days: ALL_DAYS }))), Date.now());
  const readNow = (x: Source) => { setBusy(x.id); void go('read', async () => { await call('readNow', { id: x.id }); toast(`Read “${x.name}”`); }).then(() => setBusy('')); };
  return (
    <Page title="Sources" lead="Where Autopost reads the news and what people talk about." action={<Button kind="main" icon={Plus} onClick={() => setAdd(true)}>Add source</Button>}>
      <Card title={`Your sources (${list.length})`} flush>
        {!list.length ? <Empty title="No sources yet" action={<Packs />}>Add a Facebook Page or a news site, or begin with a ready pack.</Empty> : (
          <div className="divide-y divide-line">
            {list.map((x) => (
              <div key={x.id} className="flex items-center gap-3 px-5 py-3">
                <SourceIcon kind={x.kind} />
                <div className="min-w-0 flex-1"><p className="truncate font-medium">{x.name}</p><p className="text-xs text-mute">{KINDS[x.kind].label}{x.place ? ` ${x.place}` : ''} · {!x.enabled ? 'Off' : x.lastReadAt ? `read ${ago(x.lastReadAt, now)}` : 'not read yet'}{x.enabled && x.lastFound > 0 && ` · ${x.lastFound} posts`}{x.goalOnly && (d.goals.some((g) => g.scope === 'some' && g.sourceIds.includes(x.id)) ? ' · only for goals' : ' · only for goals, but no goal uses it')}</p>{x.message && <p className={`text-xs ${x.health === 'problem' ? 'text-bad' : 'text-warn'}`}>{x.message}</p>}</div>
                <span className="hidden sm:block">{x.health === 'problem' ? <Badge tone="bad">Problem</Badge> : x.enabled && x.lastReadAt > now - 24 * HOUR && !x.message ? <Badge tone="good">Working</Badge> : null}</span>
                <Button kind="ghost" aria-label={`Read ${x.name} now`} title="Read now" icon={RefreshCw} busy={busy === x.id} onClick={() => readNow(x)} />
                <Button kind="ghost" aria-label={`Settings of ${x.name}`} title="Settings" icon={MoreVertical} onClick={() => setEdit(x)} />
                <Switch x={x} />
              </div>
            ))}
          </div>
        )}
      </Card>
      <ReadingSpeed s={s} facebook={facebook} posts={posts} />
      {add && <Modal title="Add source" onClose={() => setAdd(false)}><AddSource s={s} onDone={() => setAdd(false)} /></Modal>}
      {edit && <Edit x={edit} onClose={() => setEdit(null)} />}
    </Page>
  );
}
const Switch = ({ x }: { x: Source }) => <Toggle on={x.enabled} label={`Read ${x.name}`} onChange={(enabled) => void changeSource(x, { enabled, nextAt: Date.now(), failures: 0, health: x.health === 'problem' ? 'new' : x.health, message: '' })} />;

export function Packs() {
  const { busy, go } = useJob();
  const have = useLive(async () => new Set((await db.sources.toArray()).map((x) => x.url)));
  return (
    <div className="grid gap-2 text-left">
      {PACKS.map((p) => {
        const done = p.sources.every((x) => have?.has(x.url));
        return <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3"><div className="min-w-0 flex-1 basis-52"><p className="font-medium">{p.name}</p><p className="text-xs text-mute">{p.help}</p></div><Button busy={busy === p.id} disabled={done} onClick={() => void go(p.id, async () => { const n = await addPack(p); const s = await getSettings(); if (s.country !== p.country) await saveSettings({ country: p.country, newsLanguage: p.language }); toast(`Added ${n} sources${p.sources.length > n ? '. The others need your permission; press Add pack again to allow them.' : ''}`); void call('tick'); })}>{done ? 'Added' : 'Add pack'}</Button></div>;
      })}
    </div>
  );
}
