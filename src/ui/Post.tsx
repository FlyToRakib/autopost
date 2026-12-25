import { Check as Tick, ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { db } from '@/lib/db';
import type { Post } from '@/lib/types';
import { call } from '@/lib/actions';
import { ago, clock, day, NEXT, number, STATE, useLive, whenOf, within } from './data';
import { Badge, Button, Modal, Problem, toast, useNow } from './kit';

export const PostBadge = ({ p }: { p: Post }) => <Badge tone={STATE[p.state][0]}>{STATE[p.state][1]}</Badge>;
const editable = (p: Post) => p.state === 'waiting_review' || p.state === 'scheduled';

export async function approve(p: Post) {
  const n = await db.posts.where('id').equals(p.id).and((x) => x.state === 'waiting_review').modify({ state: 'scheduled', dueAt: Math.max(p.dueAt, Date.now()), manual: true, approved: true });
  if (!n) return toast('This post is no longer waiting.');
  toast('Approved', () => void db.posts.where('id').equals(p.id).and((x) => x.state === 'scheduled').modify({ state: 'waiting_review', manual: p.manual, approved: false }));
  await call('tick');
}
export async function skip(p: Post) {
  const n = await db.posts.where('id').equals(p.id).and((x) => editable(x) || x.state === 'needs_attention').modify({ state: 'expired', message: 'You skipped it.', skipped: true });
  if (!n) return toast('Too late: this post is already being sent.');
  toast('Skipped', () => void db.posts.update(p.id, { state: p.state, message: p.message, skipped: false }));
}

export function PostRow({ p, channel, onOpen }: { p: Post; channel: string; onOpen: () => void }) {
  const now = useNow();
  const last = p.results.at(-1);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 basis-60 rounded-md text-left">
        <span className="block truncate font-medium">{p.topicLabel}</span>
        <span className="block truncate text-mute">{p.text.replace(/\s+/g, ' ')}</span>
        <span className="block text-xs text-mute">{channel}{p.goalName && ` · ${p.goalName}`} · {p.state === 'scheduled' ? within(p.dueAt, now) : `${day(whenOf(p))} ${clock(whenOf(p))}`}{last && ` · ${number(last.likes)} likes, ${number(last.comments)} comments, ${number(last.shares)} shares`}</span>
        {p.message && p.state !== 'practice' && <span className={`block text-xs ${p.state === 'needs_attention' || p.state === 'published' ? 'text-bad' : 'text-mute'}`}>{p.message}</span>}
      </button>
      <PostBadge p={p} />
      {p.state === 'waiting_review' && <div className="flex gap-2"><Button kind="main" onClick={() => void approve(p)}>Approve</Button><Button onClick={() => void skip(p)}>Skip</Button></div>}
      {p.state === 'scheduled' && <Button onClick={() => void skip(p)}>Skip</Button>}
    </div>
  );
}

/** The words of a post with everything that led to it. */
export function PostBody({ p, brief }: { p: Post; brief?: boolean }) {
  const bad = p.checks.filter((c) => !c.ok);
  return (
    <div className="grid gap-4">
      <p className="whitespace-pre-wrap rounded-lg border border-line bg-bg p-4">{p.text}</p>
      <div>
        <h3 className="mb-1 font-semibold">Why this post?</h3>
        <p>{p.reason || 'It was the strongest topic at that time.'}</p>
        <p className="text-mute">{!p.kind || p.kind === 'normal' ? <><span className="capitalize">{p.angle}</span> post</> : p.kind === 'funny' ? 'Funny post' : 'Prediction'}{p.goalName && ` · goal: ${p.goalName}`} · feeling: {p.emotion} · topic score {p.score} of 100{p.provider && ` · written by ${p.provider}`}</p>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">Checks</h3>
        {brief && !bad.length && <p className="flex gap-2"><Tick size={16} className="mt-0.5 shrink-0 text-good" aria-hidden />Passed all {p.checks.length} checks</p>}
        <ul className="grid gap-1">
          {(brief ? bad : p.checks).map((c) => (
            <li key={c.name} className="flex gap-2">
              {c.ok ? <Tick size={16} className="mt-0.5 shrink-0 text-good" aria-label="Passed" /> : <X size={16} className="mt-0.5 shrink-0 text-bad" aria-label="Failed" />}
              <span><span className="font-medium">{c.name}.</span> <span className="text-mute">{c.note}</span></span>
            </li>
          ))}
        </ul>
      </div>
      <details>
        <summary className="rounded-md font-semibold">Facts it could use ({p.facts.length})</summary>
        <ul className="mt-2 grid gap-2">
          {p.facts.map((f, i) => <li key={i} className="text-mute"><a href={f.url} target="_blank" rel="noreferrer" className="font-medium text-ink underline">{f.source}</a>: {f.text}</li>)}
        </ul>
      </details>
    </div>
  );
}

export function PostModal({ id, onClose }: { id: string; onClose: () => void }) {
  const p = useLive(() => db.posts.get(id), [id]);
  const [text, setText] = useState<string | null>(null);
  // While the text is open here, the post does not go out.
  const editing = text !== null;
  useEffect(() => {
    if (!editing) return;
    const hold = (until: number) => void db.posts.where('id').equals(id).and(editable).modify({ holdUntil: until });
    hold(Date.now() + 3 * 60_000);
    const t = setInterval(() => hold(Date.now() + 3 * 60_000), 60_000);
    return () => { clearInterval(t); hold(0); };
  }, [editing, id]);
  if (!p) return null;
  const save = async () => {
    // The user's own words are theirs: they are sent as written.
    const n = await db.posts.where('id').equals(p.id).and(editable).modify({ text: text!.trim(), manual: true, message: 'Edited by you.' });
    if (!n) return toast('Not saved: this post was already sent or removed.');
    setText(null);
    toast('Saved');
  };
  const sure = async (found: boolean) => {
    await db.posts.update(p.id, found ? { state: 'published', publishedAt: p.submittedAt || Date.now(), message: '', resultStep: 4, resultAt: 0 } : { state: 'expired', message: 'You confirmed it was not posted.' });
  };
  return (
    <Modal title={p.topicLabel} onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2"><PostBadge p={p} /><span className="text-mute">{NEXT.includes(p.state) ? within(p.dueAt) : ago(whenOf(p))}</span></div>
      {p.message && <div className="mb-3">{p.state === 'needs_attention' ? <Problem>{p.message}</Problem> : <p className="text-mute">{p.message}</p>}</div>}
      {text === null ? <PostBody p={p} /> : <textarea autoFocus aria-label="Post text" className="input min-h-52" value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        {p.link && <a href={p.link} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 font-medium hover:bg-soft"><ExternalLink size={16} aria-hidden />Open on Facebook</a>}
        {text === null && <Button onClick={() => void navigator.clipboard.writeText(p.text).then(() => toast('Copied'))}>Copy text</Button>}
        {text !== null && <><Button onClick={() => setText(null)}>Cancel</Button><Button kind="main" disabled={!text.trim()} onClick={() => void save()}>Save text</Button></>}
        {text === null && editable(p) && <><Button onClick={() => setText(p.text)}>Edit</Button><Button onClick={() => void skip(p)}>Skip</Button></>}
        {text === null && p.state === 'waiting_review' && <Button kind="main" onClick={() => void approve(p)}>Approve</Button>}
        {p.state === 'needs_attention' && p.submittedAt > 0 && <><Button onClick={() => void sure(false)}>It was not posted</Button><Button kind="main" onClick={() => void sure(true)}>It was posted</Button></>}
        {p.state === 'needs_attention' && !p.submittedAt && <><Button onClick={() => void skip(p)}>Skip</Button><Button kind="main" onClick={() => void db.posts.update(p.id, { state: 'scheduled', dueAt: Date.now(), manual: true, approved: true, verifyCount: 0, message: '' }).then(() => call('tick'))}>Try again</Button></>}
      </div>
    </Modal>
  );
}
