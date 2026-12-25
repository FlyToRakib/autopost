import { ArrowUp, Check as Tick, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { ANTHROPIC_MODELS } from '@/ai/providers/anthropic-models';
import { API_DEFAULTS, isWeb, provider, PROVIDERS, type ProviderInfo } from '@/ai/catalog';
import { call } from '@/lib/actions';
import { db } from '@/lib/db';
import { permissionFor } from '@/lib/sources';
import { getSettings, saveSettings, saveState, type AiSettings, type ApiProviderId, type ProviderId, type Settings } from '@/lib/settings';
import type { Post } from '@/lib/types';
import { ask, change, number, useLive } from '../data';
import { Badge, Box, Button, Card, Effect, Field, More, Page, Problem, toast, useJob } from '../kit';
import { normalizeBaseUrl } from '@/ai/providers/openai-compat';
import { PostBody } from '../Post';
import { StyleForm } from '../StyleForm';

/** Connects an AI: permission, key when needed, then a real test. Only a working AI is added. */
function Connect({ p, s, onDone }: { p: ProviderInfo; s: Settings; onDone: () => void }) {
  const api = p.id as ApiProviderId;
  const saved = { ...(isWeb(p.id) ? { model: '', baseUrl: '' } : API_DEFAULTS[api]), key: '', ...s.ai.api[api] };
  const [f, setF] = useState(saved);
  const { busy, error, go } = useJob();
  const connect = () => go('test', async () => {
    const custom = p.id === 'openai_compat' ? permissionFor(f.baseUrl) : null;
    if (p.id === 'openai_compat' && !custom) throw new Error('Enter the full address, for example https://api.openai.com/v1');
    const baseUrl = custom ? normalizeBaseUrl(f.baseUrl, !!f.key.trim()) : f.baseUrl.trim();
    if (!(await ask(custom ? [custom] : p.origins))) throw new Error(`Autopost needs permission to use ${p.name}.`);
    if (p.kind === 'api') await saveSettings((x) => ({ ai: { ...x.ai, api: { ...x.ai.api, [api]: { key: f.key.trim(), model: f.model.trim(), baseUrl } } } }));
    const text = await call('testAi', { id: p.id });
    await saveSettings((x) => ({ ai: { ...x.ai, order: x.ai.order.includes(p.id) ? x.ai.order : [...x.ai.order, p.id] } }));
    toast(text);
    onDone();
  }, true);
  return (
    <form className="mt-3 grid gap-3 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      {p.kind === 'web' ? <p className="text-mute">Autopost opens {p.name} in its own small window and uses the account you are signed in to. Nothing is stored about the account.</p> : (
        <>
          {p.id === 'openai_compat' && <Field label="Address"><input className="input" value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} /></Field>}
          <Field label="API key" help="Stays in this browser. It is never put in a backup file."><input className="input" type="password" autoComplete="off" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} /></Field>
          <Field label="Model">{p.id === 'anthropic' ? <select className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>{ANTHROPIC_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select> : <input className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="Model name" />}</Field>
        </>
      )}
      <Problem>{error}</Problem>
      <div className="flex flex-wrap justify-end gap-2">{p.newChat && <Button onClick={() => void chrome.tabs.create({ url: p.newChat })}>Open {p.name}</Button>}<Button type="submit" kind="main" busy={!!busy}>{busy ? 'Testing…' : 'Connect and test'}</Button></div>
    </form>
  );
}

export function AiAccounts({ s, onConnected }: { s: Settings; onConnected?: () => void }) {
  const [open, setOpen] = useState<ProviderId | ''>('');
  const order = s.ai.order;
  const set = (o: ProviderId[], say?: string) => void change({ ai: { ...s.ai, order: o } }, say);
  const row = (p: ProviderInfo) => {
    const at = order.indexOf(p.id);
    return (
      <div key={p.id} className={`rounded-lg border p-3 ${at === 0 ? 'border-accent' : 'border-line'}`}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 basis-40"><p className="font-medium">{p.name}</p><p className="text-xs text-mute">{p.note}</p></div>
          {at === 0 && <Badge tone="good"><Tick size={14} aria-hidden />Main</Badge>}{at > 0 && <Badge tone="mute">Backup {at}</Badge>}
          {at > 0 && <Button icon={ArrowUp} onClick={() => { const o = [...order]; o.splice(at - 1, 0, o.splice(at, 1)[0]); set(o); }}>Move up</Button>}
          {at >= 0 && <Button onClick={() => set(order.filter((x) => x !== p.id), `${p.name} is off`)}>Turn off</Button>}
          <Button aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>{at >= 0 ? 'Test' : 'Connect'}</Button>
        </div>
        {open === p.id && <Connect p={p} s={s} onDone={() => { setOpen(''); void saveState({ aiRest: {} }); onConnected?.(); }} />}
      </div>
    );
  };
  const used = order.map(provider);
  const web = PROVIDERS.filter((p) => p.kind === 'web' && !order.includes(p.id));
  const api = PROVIDERS.filter((p) => p.kind === 'api' && !order.includes(p.id));
  return (
    <div className="grid gap-2">
      {used.map(row)}
      {used.length > 0 && web.length > 0 && <p className="mt-2 text-mute">Add a backup, used when the main AI is busy</p>}
      {web.map(row)}
      {api.length > 0 && <More title="Use an API key instead">{<div className="grid gap-2">{api.map(row)}</div>}</More>}
    </div>
  );
}

export function Sample({ count = 1 }: { count?: number }) {
  const [list, setList] = useState<Post[]>([]);
  const { busy, error, go } = useJob();
  const run = () => go('sample', async () => { if (!(await db.topics.count())) await call('gather'); setList(await call('sample', { count })); }, true);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3"><Button kind="main" icon={Sparkles} busy={!!busy} onClick={() => void run()}>{busy ? 'Writing…' : list.length ? 'Try again' : count > 1 ? `Write ${count} samples` : 'Try a sample'}</Button><p className="text-mute">{busy ? 'Choosing topics and writing. This can take a few minutes.' : 'From today’s real topics. Nothing is published.'}</p></div>
      <Problem>{error}</Problem>
      {list.map((p) => <article key={p.id} className="rounded-lg border border-line p-4"><h3 className="mb-3 text-lg font-semibold">{p.topicLabel}</h3><PostBody p={p} brief /></article>)}
    </div>
  );
}

export function Ai({ s }: { s: Settings }) {
  const calls = useLive(() => db.aiCalls.where('at').above(new Date().setHours(0, 0, 0, 0)).toArray()) ?? [];
  const tokens = calls.reduce((n, c) => n + c.tokens, 0);
  const set = (p: Partial<AiSettings>) => void getSettings().then((x) => change({ ai: { ...x.ai, ...p } }));
  const by = Map.groupBy(calls, (c) => c.task);
  return (
    <Page title="AI & style" lead="Which AI thinks and writes, and how your posts sound.">
      <Card title="Your AI"><AiAccounts s={s} /></Card>
      <Card title="Style of posts"><StyleForm v={s.style} onChange={(p) => void change({ style: { ...s.style, ...p } })} /></Card>
      <Card title="Sample"><Sample /></Card>
      <Card title="AI use today">
        <Effect><strong>{calls.length} question{calls.length === 1 ? '' : 's'}</strong>, about {number(tokens)} tokens. Reading, scoring and checking use none.</Effect>
        <More title="Details and limits">
          {by.size > 0 && <table className="w-full max-w-lg text-left"><thead><tr className="text-mute"><th className="py-1 font-medium">Work</th><th className="font-medium">Questions</th><th className="font-medium">Tokens</th><th className="font-medium">Problems</th></tr></thead><tbody>{[...by].map(([k, l]) => <tr key={k} className="border-t border-line tabular-nums"><td className="py-1.5">{k}</td><td>{l.length}</td><td>{number(l.reduce((n, c) => n + c.tokens, 0))}</td><td>{l.filter((c) => c.error).length}</td></tr>)}</tbody></table>}
          <div className="flex flex-wrap gap-6"><Field label="Most questions a day" help="0 means no limit."><Box type="number" min={0} value={s.ai.callsPerDay} onSave={(v) => set({ callsPerDay: Number(v) })} className="input-s w-32" /></Field><Field label="Most tokens a day" help="0 means no limit."><Box type="number" min={0} value={s.ai.tokensPerDay} onSave={(v) => set({ tokensPerDay: Number(v) })} className="input-s w-32" /></Field></div>
          <p className="text-xs text-mute">Token numbers are estimates, except for the Claude API.</p>
        </More>
      </Card>
    </Page>
  );
}
