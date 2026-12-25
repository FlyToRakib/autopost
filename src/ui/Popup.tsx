import { LayoutDashboard, Pause, Play } from 'lucide-react';
import { useEffect } from 'react';
import { db, DAY } from '@/lib/db';
import { jobsFrom, plannedToday } from '@/lib/goals';
import { setPaused } from './App';
import { statusOf, useEngine, useLive, useSettings, within } from './data';
import { activeMode } from '@/lib/settings';
import { Badge, Button, useNow } from './kit';

export function Popup() {
  const s = useSettings();
  const st = useEngine();
  const now = useNow(5000);
  const d = useLive(async () => ({ channels: await db.channels.toArray(), goals: await db.goals.toArray(), posts: await db.posts.where('dueAt').above(Date.now() - 2 * DAY).toArray() }));
  useEffect(() => { if (s) document.documentElement.dataset.theme = s.theme; }, [s?.theme]);
  if (!s || !st || !d) return <div className="h-40 w-80" />;
  const status = statusOf(s, st);
  const start = new Date(now).setHours(0, 0, 0, 0);
  const jobs = jobsFrom(d.channels, d.goals);
  const today = d.posts.filter((p) => p.dueAt >= start && ['published', activeMode(s) === 'practice' ? 'practice' : '', 'uncertain', 'submitting', 'pending_approval'].includes(p.state)).length;
  const next = d.posts.filter((p) => p.state === 'scheduled').sort((a, b) => a.dueAt - b.dueAt)[0];
  const slot = Math.min(...jobs.map((c) => c.nextSlotAt).filter((t) => t > now));
  const review = d.posts.filter((p) => p.state === 'waiting_review').length;
  const open = (hash = '') => { void chrome.tabs.create({ url: chrome.runtime.getURL(`/dashboard.html${hash}`) }); window.close(); };
  return (
    <main className="grid w-80 gap-3 p-4">
      <div className="flex items-center gap-2"><img src="/logo.svg" alt="" className="size-6" /><h1 className="text-lg font-semibold">Autopost</h1><span className="ml-auto"><Badge tone={status.tone}>{status.word}</Badge></span></div>
      {s.setupDone ? (
        <>
          <p className="text-mute">{status.note}</p>
          <div className="rounded-lg border border-line p-3"><p><strong className="tabular-nums">{today} of {plannedToday(jobs, now)}</strong> posts today</p><p className="mt-1 text-mute">{s.paused ? 'Nothing is planned while paused' : next ? <>Next: <span className="text-ink">{next.topicLabel}</span>, {within(next.dueAt, now)}</> : Number.isFinite(slot) ? `Next post ${within(slot, now).replace(/^in /, 'in about ')}` : 'Looking for a strong topic'}</p></div>
          {review > 0 && <Button onClick={() => open('#posts')}>{review} post{review === 1 ? '' : 's'} to approve</Button>}
          <div className="grid grid-cols-2 gap-2"><Button kind={s.paused ? 'main' : 'plain'} icon={s.paused ? Play : Pause} onClick={() => void setPaused(!s.paused)}>{s.paused ? 'Resume' : 'Pause'}</Button><Button icon={LayoutDashboard} onClick={() => open()}>Dashboard</Button></div>
        </>
      ) : <><p className="text-mute">Finish the five-minute setup to begin.</p><Button kind="main" onClick={() => open()}>Continue setup</Button></>}
    </main>
  );
}
