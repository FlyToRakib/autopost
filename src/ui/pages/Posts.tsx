import { PenLine } from 'lucide-react';
import { useState } from 'react';
import { db } from '@/lib/db';
import { day, DONE, NEXT, SKIPPED, useLive, whenOf } from '../data';
import { Button, Card, Empty, Loading, Page } from '../kit';
import { PostModal, PostRow } from '../Post';
import { WriteNow } from './Trends';

const TABS = { next: ['Next', NEXT, 'No post is waiting', 'Each post is written a few minutes before its time, so it uses the newest facts.'], done: ['Published', DONE, 'Nothing published yet', 'Published and practice posts show here.'], skipped: ['Skipped', SKIPPED, 'Nothing was skipped', 'Posts that did not pass a check, or that you skipped, show here with the reason.'] } as const;

export function Posts() {
  const [tab, setTab] = useState<keyof typeof TABS>('next');
  const [open, setOpen] = useState('');
  const [write, setWrite] = useState(false);
  const [shown, setShown] = useState(50);
  const d = useLive(async () => ({ posts: await db.posts.orderBy('createdAt').reverse().limit(1500).toArray(), channels: new Map((await db.channels.toArray()).map((c) => [c.id, c.name])) }));
  const [, states, none, help] = TABS[tab];
  const list = d?.posts.filter((p) => (states as readonly string[]).includes(p.state)).sort((a, b) => (tab === 'next' ? a.dueAt - b.dueAt : whenOf(b) - whenOf(a)));
  const days = Map.groupBy(list?.slice(0, shown) ?? [], (p) => day(whenOf(p)));
  return (
    <Page title="Posts" lead="What was posted, and what is next." action={<Button kind="main" icon={PenLine} onClick={() => setWrite(true)}>Write a post now</Button>}>
      <div role="tablist" aria-label="Posts" className="flex gap-1 border-b border-line">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => {
          const n = d?.posts.filter((p) => (TABS[k][1] as readonly string[]).includes(p.state)).length ?? 0;
          return <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 font-medium ${tab === k ? 'border-accent text-ink' : 'border-transparent text-mute hover:text-ink'}`}>{TABS[k][0]}{n > 0 && <span className="ml-1.5 text-mute tabular-nums">{n}</span>}</button>;
        })}
      </div>
      {!list ? <Loading /> : !list.length ? <Card><Empty title={none}>{help}</Empty></Card> : [...days].map(([name, posts]) => (
        <section key={name}><h2 className="mb-2 font-semibold text-mute">{name}</h2><div className="card divide-y divide-line">{posts.map((p) => <PostRow key={p.id} p={p} channel={d!.channels.get(p.channelId) ?? 'Removed channel'} onOpen={() => setOpen(p.id)} />)}</div></section>
      ))}
      {list && list.length > shown && <Button className="justify-self-center" onClick={() => setShown(shown + 50)}>Show more</Button>}
      {open && <PostModal id={open} onClose={() => setOpen('')} />}
      {write && <WriteNow onClose={() => setWrite(false)} onDone={(id) => { setWrite(false); setOpen(id); }} />}
    </Page>
  );
}
