import { useEffect, useState } from 'react';
import { exportAll, importAll } from '@/lib/backup';
import { db } from '@/lib/db';
import { activeMode, getSettings, type Mode, type Settings as S } from '@/lib/settings';
import { change, clock, day } from '../data';
import { Box, Button, Card, Confirm, Field, Page, Radios, SwitchRow, toast, useJob } from '../kit';

export const MODES: { value: Mode; label: string; help: string; tag?: string }[] = [
  { value: 'autopilot', label: 'Autopilot', help: 'Autopost writes, checks and publishes by itself.', tag: 'Recommended' },
  { value: 'review', label: 'Review first', help: 'You approve each post before it goes out.' },
  { value: 'practice', label: 'Practice', help: 'Everything runs, but nothing is published.' },
];
export function useOptional(name: 'background' | 'power'): [boolean, (on: boolean) => Promise<boolean>] {
  const [on, setOn] = useState(false);
  useEffect(() => void chrome.permissions.contains({ permissions: [name] }).then(setOn), [name]);
  return [on, async (want) => { const ok = want ? await chrome.permissions.request({ permissions: [name] }) : !(await chrome.permissions.remove({ permissions: [name] })); setOn(ok); return ok; }];
}

export function Settings({ s }: { s: S }) {
  const [background, setBackground] = useOptional('background');
  const [, setPower] = useOptional('power');
  const [wipe, setWipe] = useState(false);
  const { go } = useJob();
  const save = async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([await exportAll()], { type: 'application/json' }));
    a.download = `autopost-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const open = (f?: File) => f && void go('import', async () => { const n = await importAll(await f.text()); toast(`Added ${n.sources} sources and ${n.channels} channels. Autopost is paused until you resume.`); });
  const power = async (on: boolean) => { if (!on || (await setPower(true))) await change({ keepAwake: on }); };
  return (
    <Page title="Settings" lead="How Autopost runs on this computer.">
      <Card title="Mode">
        <Radios label="Mode" value={s.mode} onChange={(mode) => void change({ mode, practiceUntil: 0 })} options={MODES} />
        {s.mode !== 'practice' && activeMode(s) === 'practice' && <p className="mt-3 text-mute">Practising until {day(s.practiceUntil)} {clock(s.practiceUntil)}, then this mode starts. Choose the mode again to start it now.</p>}
      </Card>
      <Card title="Startup">
        <SwitchRow title="Start with the computer" help="Chrome keeps running in the background after you close its windows." on={background} onChange={(v) => void setBackground(v)} />
        <SwitchRow title="Continue after a restart" help="Off: Autopost waits paused until you resume." on={s.resumeAfterRestart} onChange={(resumeAfterRestart) => void change({ resumeAfterRestart })} />
        <SwitchRow title="Keep the computer awake" help="Autopost cannot work while the computer sleeps." on={s.keepAwake} onChange={(v) => void power(v)} />
      </Card>
      <Card title="Safety">
        <Field label="Most Facebook posts a day, all channels together" help="0 means no limit. Pages with the official API and webhooks do not count."><Box type="number" min={0} max={1000} value={s.accountPostsPerDay} onSave={(v) => void change({ accountPostsPerDay: Number(v) })} className="input-s w-24" /></Field>
        <p className="mt-3 text-mute">When Facebook asks to slow down, Autopost rests for 6 hours, then 24 hours, then waits for you. When Facebook shows a sign-in or security check, it stops and tells you. This cannot be turned off.</p>
      </Card>
      <Card title="Look and notifications">
        <Field label="Theme"><select className="input max-w-xs" value={s.theme} onChange={(e) => void change({ theme: e.target.value as S['theme'] })}><option value="system">Same as the computer</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
        <SwitchRow title="Tell me when something needs me" help="Sign-in, a problem with a channel, or a post to approve." on={s.notify} onChange={(notify) => void change({ notify })} />
      </Card>
      <Card title="News region"><div className="flex flex-wrap gap-6"><Field label="Country" help="Two letters, for example BD."><Box value={s.country} onSave={(v) => /^[a-z]{2}$/i.test(v) && void change({ country: v.toUpperCase() })} className="input-s w-24" /></Field><Field label="Language" help="For example bn or en."><Box value={s.newsLanguage} onSave={(v) => /^[a-z]{2,3}$/i.test(v) && void change({ newsLanguage: v.toLowerCase() })} className="input-s w-24" /></Field></div><p className="mt-2 text-xs text-mute">Used when you add words to follow in the news.</p></Card>
      <Card title="Data">
        <Field label="Keep collected posts for, days"><Box type="number" min={3} max={90} value={s.keepDays} onSave={(v) => void change({ keepDays: Number(v) })} className="input-s w-24" /></Field>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => void save()}>Save a backup</Button>
          <label className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 font-medium hover:bg-soft has-focus-visible:outline-2 has-focus-visible:outline-accent">Open a backup<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <Button kind="danger" onClick={() => setWipe(true)}>Delete everything</Button>
        </div>
        <p className="mt-2 text-xs text-mute">All data stays in this browser. A backup never holds keys, tokens or secrets.</p>
      </Card>
      {wipe && <Confirm title="Delete everything?" text="Sources, channels, goals, topics, post history, keys and settings are deleted from this browser. Posts on Facebook stay. This cannot be undone." action="Delete everything" onYes={() => void (async () => { await Promise.all(db.tables.map((t) => t.clear())); await chrome.storage.local.clear(); await getSettings(); location.hash = ''; location.reload(); })()} onClose={() => setWipe(false)} />}
    </Page>
  );
}
