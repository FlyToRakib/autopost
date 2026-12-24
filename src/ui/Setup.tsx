import { Check as Tick } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { call } from '@/lib/actions';
import { db, DAY } from '@/lib/db';
import { saveSettings, type Mode, type Settings, type State } from '@/lib/settings';
import { change, TYPE, useLive } from './data';
import { Badge, Button, Problem, Radios, SwitchRow, useJob } from './kit';
import { AiAccounts, Sample } from './pages/Ai';
import { AddChannel, PostingForm } from './pages/Channels';
import { MODES } from './pages/Settings';
import { AddSource, Packs, SourceIcon } from './pages/Sources';
import { StyleForm } from './StyleForm';

const STEPS = ['Welcome', 'AI', 'Facebook', 'Sources', 'Channel', 'Style', 'Preview', 'Start'];

export function Setup({ s, st }: { s: Settings; st: State }) {
  const step = Math.min(s.setupStep, STEPS.length - 1);
  const d = useLive(async () => ({ sources: await db.sources.toArray(), channels: await db.channels.toArray() })) ?? { sources: [], channels: [] };
  const [mode, setMode] = useState<Mode>(s.mode);
  const [firstDay, setFirstDay] = useState(true);
  const { busy, error, go } = useJob();
  const to = (n: number) => { void saveSettings({ setupStep: n }); window.scrollTo(0, 0); };
  const start = async () => {
    await saveSettings({ setupDone: true, paused: false, mode, practiceUntil: mode !== 'practice' && firstDay ? Date.now() + DAY : 0 });
    await call('tick');
  };
  const screens: { title: string; lead: ReactNode; body?: ReactNode; next?: string; ready?: boolean; skip?: string }[] = [
    { title: 'Welcome to Autopost', lead: 'Autopost reads the news and Facebook pages you choose, finds what people care about now, writes a post about it and publishes it for you. Setup takes about five minutes.', next: 'I understand, begin', body: (
      <div className="rounded-lg border border-warn/50 bg-warn/10 p-4"><h2 className="mb-2 font-semibold">Please read this first</h2><ul className="grid list-disc gap-1.5 pl-5"><li>Facebook’s rules do not allow automatic reading and posting through a browser. Facebook may limit or close an account that does this.</li><li>Autopost works slowly and stops when Facebook warns, but no tool can remove this risk. The official API for Pages is the safest way to post.</li><li>AI can make mistakes. Every post is checked against its sources, and you stay responsible for what is published.</li></ul></div>) },
    { title: 'Choose your AI', lead: 'It decides the topic and writes the posts. Use an account you already have, no key needed.', body: <AiAccounts s={s} />, ready: s.ai.order.length > 0 },
    { title: 'Check Facebook', lead: 'Autopost uses the Facebook account you are signed in to in this browser. It never asks for your password.', skip: 'I do not use Facebook in this browser', ready: !!st.account, body: (
      <div className="grid gap-3">{st.account ? <p className="flex items-center gap-2 rounded-lg bg-good/10 px-4 py-3 text-good"><Tick size={18} aria-hidden />Signed in{st.account.name ? ` as ${st.account.name}` : ''}</p> : <p className="text-mute">Sign in on facebook.com in a normal tab first, then check.</p>}<Problem>{error}</Problem><div className="flex flex-wrap gap-2"><Button onClick={() => void chrome.tabs.create({ url: 'https://www.facebook.com/' })}>Open Facebook</Button><Button kind={st.account ? 'plain' : 'main'} busy={busy === 'fb'} onClick={() => void go('fb', () => call('checkFacebook'), true)}>{busy === 'fb' ? 'Checking…' : st.account ? 'Check again' : 'Check sign-in'}</Button></div></div>) },
    { title: 'Where should it read?', lead: 'Add a ready pack, your own links, or both. Ten to twenty sources work well.', ready: d.sources.length > 0, body: (
      <div className="grid gap-5"><Packs /><AddSource s={s} />{d.sources.length > 0 && <div><h2 className="mb-2 font-semibold">Added ({d.sources.length})</h2><ul className="grid gap-2 sm:grid-cols-2">{d.sources.map((x) => <li key={x.id} className="flex items-center gap-2"><SourceIcon kind={x.kind} /><span className="truncate">{x.name}</span></li>)}</ul></div>}</div>) },
    { title: 'Where should it post?', lead: 'You can add more channels later.', ready: d.channels.length > 0, skip: 'Add it later', body: d.channels.length ? <div className="grid gap-2">{d.channels.map((c) => <p key={c.id} className="flex items-center gap-2 rounded-lg bg-good/10 px-4 py-3"><Tick size={18} className="text-good" aria-hidden />{c.name}<Badge tone="mute">{TYPE[c.type]}</Badge></p>)}</div> : <AddChannel onDone={() => undefined} /> },
    { title: 'How should it post?', lead: 'You can change everything later.', body: <div className="grid gap-6"><StyleForm basic v={s.style} onChange={(p) => void change({ style: { ...s.style, ...p } })} />{d.channels[0] && <div className="border-t border-line pt-5"><h2 className="mb-3 font-semibold">{d.channels[0].name}</h2><PostingForm c={d.channels[0]} /></div>}</div> },
    { title: 'See it work', lead: 'Three sample posts from today’s real topics. Nothing is published.', body: <Sample count={3} /> },
    { title: 'Ready to start', lead: 'Choose how much Autopost does alone. You can change this at any time.', next: 'Start Autopost', body: (
      <div className="grid gap-4"><Radios label="Mode" value={mode} onChange={setMode} options={MODES} />{mode !== 'practice' && <SwitchRow title="Practise for the first 24 hours" help="You see what it would post. Then it starts by itself." on={firstDay} onChange={setFirstDay} />}</div>) },
  ];
  const c = screens[step];
  const ready = c.ready ?? true;
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-6 flex items-center gap-3"><img src="/logo.svg" alt="" className="size-9" /><p className="text-lg font-semibold">Autopost</p><p className="ml-auto text-mute">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p></div>
      <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} className="mb-6 h-1.5 rounded-full bg-mute/20"><div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
      <section className="card p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
        <p className="mb-5 mt-1 text-mute">{c.lead}</p>
        {c.body}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          {step > 0 ? <Button onClick={() => to(step - 1)}>Back</Button> : <span />}
          <div className="flex flex-wrap gap-2">
            {!ready && c.skip && <Button kind="ghost" onClick={() => to(step + 1)}>{c.skip}</Button>}
            <Button kind="main" disabled={!ready} busy={busy === 'start'} onClick={() => { if (step === STEPS.length - 1) void go('start', start); else { if (step === 0) void saveSettings({ riskAccepted: true }); to(step + 1); } }}>{c.next ?? 'Continue'}</Button>
          </div>
        </div>
      </section>
    </main>
  );
}
