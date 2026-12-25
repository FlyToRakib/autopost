import { BarChart3, Bot, Flame, House, Menu, Newspaper, Pause, Play, Rss, Send, Settings as Gear, Target } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call } from '@/lib/actions';
import { saveSettings } from '@/lib/settings';
import { statusOf, useEngine, useSettings } from './data';
import { Button, Toasts } from './kit';
import { Ai } from './pages/Ai';
import { Channels } from './pages/Channels';
import { Goals } from './pages/Goals';
import { Home } from './pages/Home';
import { Posts } from './pages/Posts';
import { Results } from './pages/Results';
import { Settings } from './pages/Settings';
import { Sources } from './pages/Sources';
import { Trends } from './pages/Trends';
import { Setup } from './Setup';

const PAGES = { home: ['Home', House], trends: ['Trends', Flame], posts: ['Posts', Newspaper], results: ['Results', BarChart3], sources: ['Sources', Rss], channels: ['Channels', Send], goals: ['Goals', Target], style: ['AI & style', Bot], settings: ['Settings', Gear] } as const;
export type PageId = keyof typeof PAGES;
export type Go = (p: PageId) => void;
const DAILY: PageId[] = ['home', 'trends', 'posts', 'results'];
const SETUP: PageId[] = ['sources', 'channels', 'goals', 'style', 'settings'];
const current = (): PageId => { const h = location.hash.slice(1); return h in PAGES ? (h as PageId) : 'home'; };
const DOT = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', accent: 'bg-accent', mute: 'bg-mute' };

export const setPaused = (paused: boolean) => saveSettings({ paused }).then(() => (paused ? undefined : call('tick')));

export function App() {
  const s = useSettings();
  const st = useEngine();
  const [page, setPage] = useState(current);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const on = () => { setPage(current()); setMenu(false); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => { if (s) document.documentElement.dataset.theme = s.theme; }, [s?.theme]);
  if (!s || !st) return null;
  if (!s.setupDone) return <><Setup s={s} st={st} /><Toasts /></>;
  const go: Go = (p) => { location.hash = p; };
  const status = statusOf(s, st);
  const link = (id: PageId) => {
    const [label, Icon] = PAGES[id];
    return <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined} className={`flex min-h-10 items-center gap-3 rounded-lg px-3 ${page === id ? 'bg-soft font-semibold text-accent' : 'text-mute hover:bg-soft hover:text-ink'}`}><Icon size={18} aria-hidden />{label}</a>;
  };
  return (
    <div className="min-h-screen md:grid md:grid-cols-[13.5rem_1fr]">
      <aside className={`border-line bg-panel md:sticky md:top-0 md:h-screen md:border-r ${menu ? 'border-b' : ''}`}>
        <div className="flex items-center gap-2.5 px-5 py-4"><img src="/logo.svg" alt="" className="size-7" /><span className="text-lg font-semibold">Autopost</span><Button kind="ghost" icon={Menu} aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)} className="ml-auto md:hidden" /></div>
        <nav aria-label="Main" className={`gap-1 px-3 pb-4 md:grid ${menu ? 'grid' : 'hidden'}`}>{DAILY.map(link)}<p className="px-3 pb-1 pt-4 text-xs font-medium text-mute">Setup</p>{SETUP.map(link)}</nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-panel px-4 py-2.5 md:px-8">
          <span className={`size-2.5 shrink-0 rounded-full ${DOT[status.tone]}`} aria-hidden /><p className="min-w-0 truncate" aria-live="polite"><strong className="font-semibold">{status.word}</strong> <span className="text-mute max-sm:hidden">{status.note}</span></p>
          <Button className="ml-auto" kind={s.paused ? 'main' : 'plain'} icon={s.paused ? Play : Pause} onClick={() => void setPaused(!s.paused)}>{s.paused ? 'Resume' : 'Pause'}</Button>
        </header>
        <main className="mx-auto max-w-[1100px] px-4 py-6 md:px-8">
          {page === 'home' && <Home s={s} st={st} go={go} />}
          {page === 'trends' && <Trends go={go} />}
          {page === 'posts' && <Posts />}
          {page === 'results' && <Results />}
          {page === 'sources' && <Sources s={s} />}
          {page === 'channels' && <Channels s={s} go={go} />}
          {page === 'goals' && <Goals s={s} go={go} />}
          {page === 'style' && <Ai s={s} />}
          {page === 'settings' && <Settings s={s} />}
        </main>
      </div>
      <Toasts />
    </div>
  );
}
