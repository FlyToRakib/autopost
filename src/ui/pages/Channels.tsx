import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { call } from '@/lib/actions';
import { newChannel } from '@/lib/channels';
import { db, deleteChannel } from '@/lib/db';
import { averageGap, targetToday } from '@/lib/pace';
import { getSettings, type Settings } from '@/lib/settings';
import { facebookTarget, permissionFor } from '@/lib/sources';
import type { Channel, ChannelType, Goal } from '@/lib/types';
import { ask, changeChannel, span, TYPE, useLive } from '../data';
import { Badge, Box, Button, Card, Confirm, Effect, Empty, Field, Loading, Modal, More, Page, Problem, Radios, SwitchRow, toast, Toggle, useJob } from '../kit';
import { StyleForm } from '../StyleForm';
import type { Go } from '../App';
import { DayPicker } from './Sources';

export function AddChannel({ onDone }: { onDone: (c: Channel) => void }) {
  const [type, setType] = useState<ChannelType>('page');
  const [url, setUrl] = useState('');
  const [asset, setAsset] = useState('');
  const [secret, setSecret] = useState('');
  const [name, setName] = useState('');
  const { busy, error, go, setError } = useJob();
  const add = () => go('add', async () => {
    let d = { name: '', url: '', targetId: '', secret: '' };
    if (type === 'webhook') {
      const p = permissionFor(url);
      if (!p) throw new Error('Paste the full address of your webhook.');
      if (!(await ask([p]))) throw new Error('Autopost needs your permission to send to this address.');
      d = { name: name.trim() || new URL(url).hostname, url: url.trim(), targetId: '', secret: secret.trim() };
      await call('testWebhook', { channel: newChannel(type, d) });
    } else if (type === 'page_api') {
      if (!(await ask(['https://graph.facebook.com/*']))) throw new Error('Autopost needs permission to use the Facebook API.');
      const p = await call('pageInfo', { token: secret.trim() });
      d = { name: p.name, url: p.link ?? `https://www.facebook.com/${p.id}`, targetId: p.id, secret: secret.trim() };
    } else {
      const t = facebookTarget(url);
      if (!t) throw new Error('Paste the link of your Facebook Page, group or profile.');
      if (type === 'group' && t.place !== 'group') throw new Error('This is not a group link. It should look like facebook.com/groups/…');
      if (type !== 'group' && t.place === 'group') throw new Error('This is a group link. Choose “Facebook Group” above.');
      const who = await call('identify', { url: t.url });
      if (!who.me) throw new Error('Facebook is not signed in. Sign in on facebook.com in this browser, then try again.');
      if (type === 'profile') {
        if (who.id !== who.me) throw new Error('This is not the profile you are signed in with. Autopost can post only to your own profile.');
        d = { name: who.name || who.meName, url: t.url, targetId: who.me, secret: '' };
      } else {
        // Business Suite and the public page can use different numbers for one Page, so the user can give theirs.
        const given = asset.match(/asset_id=(\d+)/)?.[1] ?? asset.match(/^\s*(\d{5,})\s*$/)?.[1];
        if (type === 'page' && asset.trim() && !given) throw new Error('The Business Suite link should contain asset_id= and a number.');
        const id = type === 'page' ? given ?? who.id : who.id;
        if (!id) throw new Error('Facebook did not show the ID of this place. Check the link.');
        d = { name: who.name, url: t.url, targetId: id, secret: '' };
      }
    }
    if (await db.channels.filter((c) => c.type === type && c.url === d.url && c.targetId === d.targetId).count()) throw new Error('You already added this channel.');
    const c = newChannel(type, d);
    await db.channels.add(c);
    toast(`Added “${c.name}”`);
    onDone(c);
  }, true);
  const facebook = ['page', 'group', 'profile'].includes(type);
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <Radios label="Kind of channel" value={type} onChange={(t) => { setType(t); setError(''); }} options={[
        { value: 'page', label: TYPE.page, help: 'Through your browser. You need to manage the Page.', tag: 'Most used' },
        { value: 'group', label: TYPE.group, help: 'A group where you may post.' },
        { value: 'profile', label: TYPE.profile, help: 'Your own profile.' },
        { value: 'page_api', label: TYPE.page_api, help: 'Safest way. Needs a Page access token from Meta.' },
        { value: 'webhook', label: TYPE.webhook, help: 'Send each finished post to your own app.' },
      ]} />
      {facebook && <Field label="Link" help="Open it on Facebook and copy the address."><input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={type === 'group' ? 'https://www.facebook.com/groups/…' : 'https://www.facebook.com/…'} /></Field>}
      {type === 'page' && <Field label="Business Suite link (optional)" help="Only if posting opens the wrong Page: open business.facebook.com, choose the Page and copy the address."><input className="input" value={asset} onChange={(e) => setAsset(e.target.value)} placeholder="https://business.facebook.com/latest/home?asset_id=…" /></Field>}
      {type === 'webhook' && <><Field label="Address"><input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hook" /></Field><Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="My app" /></Field><Field label="Secret (optional)" help="Used to sign each message, so your app knows it is from you."><input className="input" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field></>}
      {type === 'page_api' && <Field label="Page access token" help="Stays in this browser. Needs pages_manage_posts and pages_read_engagement."><input className="input" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>}
      <Problem>{error}</Problem>
      <Button type="submit" kind="main" busy={!!busy} disabled={type === 'page_api' ? !secret.trim() : !url.trim()} className="justify-self-end">{busy ? 'Checking…' : 'Check and add'}</Button>
    </form>
  );
}

export function PostingForm({ c }: { c: Channel }) {
  const set = (p: Partial<Channel>) => void changeChannel(c, p);
  const now = Date.now();
  const today = targetToday(c, now);
  const gap = c.gapMin > 0 ? (c.gapMin + Math.max(c.gapMin, c.gapMax)) / 2 : averageGap(c);
  const possible = Math.floor((averageGap(c, 1) || 1) / Math.max(2, gap));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-6">
        <Field label="Posts per day"><Box type="number" label="Posts per day" min={1} max={500} value={c.postsPerDay} onSave={(v) => set({ postsPerDay: Number(v) })} className="input-s w-24" /></Field>
        {c.when !== 'fixed' && <div><p className="mb-1 font-medium">Posting hours</p><div className="flex items-center gap-2"><Box type="time" label="Post from" value={c.from} onSave={(from) => set({ from })} className="input-s" /> to <Box type="time" label="Post until" value={c.to} onSave={(to) => set({ to })} className="input-s" /></div></div>}
        <Field label="When"><select className="input-s" value={c.when} onChange={(e) => set({ when: e.target.value as Channel['when'] })}><option value="ai">AI chooses</option><option value="even">Spread evenly</option><option value="random">Random times</option><option value="fixed">Fixed times</option></select></Field>
      </div>
      {c.when === 'fixed' && <Field label="Times" help="Separate with commas, for example 09:00, 13:30, 20:00."><Box value={c.times.join(', ')} onSave={(v) => { const times = v.split(/[,\s]+/).filter((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t)).map((t) => t.padStart(5, '0')); if (times.length) set({ times: [...new Set(times)].sort() }); }} /></Field>}
      <Effect>
        {c.when === 'fixed' ? <>Up to <strong>{Math.min(c.times.length, c.postsPerDay)} posts a day</strong>, at {c.times.join(', ')}.</> : <>About one post every <strong>{span(gap)}</strong>.{c.gapMin > 0 && possible < c.postsPerDay && ` With this gap about ${possible} posts fit in a day.`}</>}
        {today < c.postsPerDay && <> Slow start: <strong>{today} today</strong>, growing to {c.postsPerDay} in {c.slowStartDays} days.</>}
        {c.postsPerDay >= 40 && c.type !== 'webhook' && c.type !== 'page_api' && <span className="mt-1 block text-warn">Many posts a day can lower your reach, and Facebook may limit the account. A Page is safer than a group or profile.</span>}
      </Effect>
      <More title="Advanced: gap, days, topics, style">
        <div><p className="mb-1 font-medium">Days</p><DayPicker value={c.days} onChange={(days) => set({ days })} /></div>
        <div><p className="mb-1 font-medium">Minutes between posts</p><div className="flex items-center gap-2"><Box type="number" label="Shortest gap" min={0} max={1440} value={c.gapMin} onSave={(v) => set({ gapMin: Number(v), gapMax: Math.max(Number(v), c.gapMax) })} className="input-s w-20" /> to <Box type="number" label="Longest gap" min={0} max={1440} value={c.gapMax} onSave={(v) => set({ gapMax: Number(v) })} className="input-s w-20" /></div><p className="mt-1 text-xs text-mute">0 means it follows from posts per day.</p></div>
        <div><p className="mb-1 font-medium">Busy hours</p><div className="flex items-center gap-2"><Box type="time" label="Busy from" value={c.busyFrom} onSave={(busyFrom) => set({ busyFrom })} className="input-s" /> to <Box type="time" label="Busy until" value={c.busyTo} onSave={(busyTo) => set({ busyTo })} className="input-s" /></div><p className="mt-1 text-xs text-mute">Posts come closer together in this time.</p></div>
        <Field label={`Topic strength: ${c.minScore} of 100`} help="Only post topics with at least this score. 60 suits most Pages."><input type="range" min={0} max={90} step={5} value={c.minScore} onChange={(e) => void db.channels.update(c.id, { minScore: Number(e.target.value) })} className="w-full max-w-sm accent-(--accent)" /></Field>
        <SwitchRow title="Always reach the number" help="Use weaker topics when there are not enough strong ones." on={c.fill} onChange={(fill) => set({ fill })} />
        <SwitchRow title="Breaking news" help="Post a big story at once, before the next planned time." on={c.breaking} onChange={(breaking) => set({ breaking })} />
        <div className="flex flex-wrap gap-6"><Field label="Posts on one topic"><Box type="number" min={1} max={10} value={c.postsPerTopic} onSave={(v) => set({ postsPerTopic: Number(v) })} className="input-s w-20" /></Field><Field label="Hours before the same topic again"><Box type="number" min={0} max={168} value={c.cooldownHours} onSave={(v) => set({ cooldownHours: Number(v) })} className="input-s w-20" /></Field><Field label="Slow start, days"><Box type="number" min={0} max={30} value={c.slowStartDays} onSave={(v) => set({ slowStartDays: Number(v) })} className="input-s w-20" /></Field></div>
        <OwnStyle c={c} />
      </More>
    </div>
  );
}
function OwnStyle({ c }: { c: Channel }) {
  const shared = useLive(async () => (await getSettings()).style);
  return (
    <div className="grid gap-3"><SwitchRow title="Own style for this channel" help="Off: uses AI & style." on={!!c.style} onChange={(on) => shared && void changeChannel(c, { style: on ? shared : null })} />{c.style && <div className="rounded-lg border border-line p-4"><StyleForm v={c.style} onChange={(p) => void changeChannel(c, { style: { ...c.style!, ...p } })} /></div>}</div>
  );
}

/** Goals that post here, and whether the normal posts go on beside them. */
function Together({ c, goals, go }: { c: Channel; goals: Goal[]; go: Go }) {
  if (!goals.length && !c.normalOff) return null;
  const on = goals.filter((g) => g.enabled);
  return (
    <div className="mb-4 grid gap-2 rounded-lg border border-line px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><p>{goals.length ? <>Goals posting here: <strong>{goals.map((g) => `${g.name}${g.enabled ? '' : ' (off)'}`).join(', ')}</strong></> : 'No goal posts here.'}</p><Button onClick={() => go('goals')}>See goals</Button></div>
      <SwitchRow title="Normal trending posts" help="Off: this channel gets only posts from goals." on={!c.normalOff} onChange={(v) => void changeChannel(c, { normalOff: !v })} />
      {c.normalOff && !on.length && <Problem>Nothing is posted here now: normal posts are off and no goal is on.</Problem>}
      <Field label="Most posts a day from everything together" help="0 means no shared limit."><Box type="number" min={0} max={500} value={c.maxPerDay ?? 0} onSave={(v) => void changeChannel(c, { maxPerDay: Number(v) })} className="input-s w-24" /></Field>
    </div>
  );
}

export function Channels({ s, go: open }: { s: Settings; go: Go }) {
  const [add, setAdd] = useState(false);
  const [del, setDel] = useState<Channel | null>(null);
  const list = useLive(() => db.channels.toArray());
  const goals = useLive(() => db.goals.toArray()) ?? [];
  const { busy, go } = useJob();
  if (!list) return <Loading rows={4} />;
  return (
    <Page title="Channels" lead="Where posts go, how many and when." action={<Button kind="main" icon={Plus} onClick={() => setAdd(true)}>Add channel</Button>}>
      {!list.length && <Card><Empty title="No channel yet">Add your Facebook Page, a group, your profile, or a webhook.</Empty></Card>}
      {[...list].sort((a, b) => a.createdAt - b.createdAt).map((c) => (
        <section key={c.id} className="card p-5" aria-label={c.name}>
          <div className="mb-4 flex items-center gap-3">
            <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-semibold">{c.name}</h2><p className="text-xs text-mute">{TYPE[c.type]}{s.paused && ' · Autopost is paused'}</p></div>
            {c.health === 'problem' && <Badge tone="bad">Needs attention</Badge>}
            {c.type === 'webhook' && <Button busy={busy === c.id} onClick={() => void go(c.id, async () => { await call('testWebhook', { channel: c }); toast('The test was received'); })}>Send test</Button>}
            <Button kind="ghost" icon={Trash2} aria-label={`Delete ${c.name}`} title="Delete" onClick={() => setDel(c)} />
            <Toggle on={c.enabled} label={`Post to ${c.name}`} onChange={(enabled) => void changeChannel(c, { enabled, ...(enabled && { health: 'new', failures: 0, message: '' }) })} />
          </div>
          {c.message && <div className="mb-4"><Problem>{c.message}{!c.enabled && ' Solve it, then turn the channel on.'}</Problem></div>}
          <Together c={c} goals={goals.filter((g) => g.channelId === c.id)} go={open} />
          {!c.normalOff && <PostingForm c={c} />}
        </section>
      ))}
      {add && <Modal title="Add channel" onClose={() => setAdd(false)}><AddChannel onDone={() => { setAdd(false); void call('tick'); }} /></Modal>}
      {del && <Confirm title={`Delete “${del.name}”?`} text="Its goals and the posts waiting for it are deleted. Posts already on Facebook stay there." action="Delete" onYes={() => void deleteChannel(del.id)} onClose={() => setDel(null)} />}
    </Page>
  );
}
