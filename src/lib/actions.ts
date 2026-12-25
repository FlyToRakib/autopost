import { ask } from '@/ai/router';
import { isWeb, provider } from '@/ai/catalog';
import { AiError } from '@/ai/errors';
import { NoAi } from '@/ai/router';
import { candidates, decide, labelTopics, newPost, write } from './brain';
import { newChannel, pageInfo, sendWebhook } from './channels';
import { db } from './db';
import { prepare, recover, tick } from './engine';
import { identify, visit } from './facebook';
import { countVisit, collect, politeWait, readSource, rescore } from './reader';
import { getSettings, saveState, type ProviderId } from './settings';
import { newSource } from './sources';
import type { Channel, Collected, Post, Source } from './types';

/** What the dashboard and popup can ask the engine to do. */
export interface Actions {
  tick: { in: undefined; out: void };
  testAi: { in: { id: ProviderId }; out: string };
  checkFacebook: { in: undefined; out: { id: string; name: string } };
  identify: { in: { url: string }; out: { id: string; name: string; kind: string; me: string; meName: string } };
  pageInfo: { in: { token: string }; out: { id: string; name: string; link?: string } };
  previewSource: { in: { source: Pick<Source, 'kind' | 'url' | 'place' | 'name'> }; out: { name: string; items: Collected[] } };
  readNow: { in: { id: string }; out: void };
  gather: { in: undefined; out: number };
  sample: { in: { count: number; channelId?: string }; out: Post[] };
  postNow: { in: { channelId: string; topicId?: string }; out: Post };
  testWebhook: { in: { channel: Channel }; out: void };
}
type Handlers = { [K in keyof Actions]: (i: Actions[K]['in']) => Promise<Actions[K]['out']> };

export const handlers: Handlers = {
  tick: async () => { void tick(); },
  async testAi({ id }) {
    const { ai } = await getSettings();
    try {
      const r = await ask(id, ai, 'This is a connection test. Reply with exactly the single word: OK');
      if (!/\bok\b/i.test(r.text)) throw new Error(`${provider(id).name} answered something unexpected: “${r.text.slice(0, 60)}”.`);
      await saveState((s) => { const rest = { ...s.aiRest }; delete rest[id]; return { aiRest: rest }; });
      return `${provider(id).name} works.`;
    } catch (e) {
      if (e instanceof AiError && e.code === 'NOT_LOGGED_IN' && isWeb(id)) throw new Error(`Sign in to ${provider(id).name} in a normal tab, then test again.`);
      throw e;
    }
  },
  async checkFacebook() {
    const who = await identify('https://www.facebook.com/', true);
    if (!who.me) throw new Error('Facebook is not signed in. Sign in on facebook.com in this browser, then check again.');
    return { id: who.me, name: who.meName };
  },
  identify: ({ url }) => identify(url),
  pageInfo: ({ token }) => pageInfo(token),
  async previewSource({ source }) {
    const { reading } = await getSettings();
    if (source.kind !== 'facebook') return { name: source.name, items: (await collect(newSource(source), reading)).slice(0, 5) };
    const started = Date.now();
    try {
      const { posts, identity } = await visit(source.url, { ...reading, screens: [1, 2] }, () => false);
      if (!posts.length) throw new Error('The page opened, but no posts could be read. It may be private, empty, or not available to your account.');
      return { name: identity?.name || source.name, items: posts.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0)).slice(0, 5) };
    } finally { await countVisit(reading, started); }
  },
  async readNow({ id }) {
    const s = await db.sources.get(id);
    if (!s) return;
    const started = Date.now();
    await readSource(s);
    if (s.kind === 'facebook') await countVisit((await getSettings()).reading, started);
    await rescore();
    const after = await db.sources.get(id);
    if (after?.message) throw new Error(after.message);
  },
  /** Setup: reads the feeds once, so real topics can be shown before anything runs. */
  async gather() {
    const feeds = (await db.sources.toArray()).filter((x) => x.enabled && x.kind !== 'facebook' && !x.lastReadAt);
    for (const [i, s] of feeds.entries()) {
      if (((await db.sources.get(s.id))?.nextAt ?? 0) > Date.now()) continue;
      await readSource(s);
      await politeWait(s, feeds[i + 1]);
    }
    const fb = (await db.sources.toArray()).filter((x) => x.enabled && x.kind === 'facebook' && !x.lastReadAt).slice(0, 2);
    for (const s of fb) { const t = Date.now(); await readSource(s).catch(() => undefined); await countVisit((await getSettings()).reading, t); }
    await rescore();
    return db.topics.count();
  },
  /** Writes sample posts from today's topics. They are shown, never saved or published. */
  async sample({ count, channelId }) {
    const { style } = await getSettings();
    const c = (channelId ? await db.channels.get(channelId) : (await db.channels.toArray())[0]) ?? newChannel('page', { name: 'My Page', url: '', targetId: '', secret: '' });
    const lenient = { ...c, minScore: 0, fill: true, postsPerTopic: 5 };
    let list = await candidates(lenient, style, Date.now());
    if (!list.length) throw new Error('No topics yet. Add more sources, or wait a few minutes.');
    const unnamed = list.map((k) => k.topic).filter((t) => !t.labelled);
    if (unnamed.length) { await labelTopics(unnamed, style.language); list = await candidates(lenient, style, Date.now()); }
    const { picks } = await decide(lenient, style, list, count, true);
    const out: Post[] = [];
    for (const p of picks) {
      const k = list.find((x) => x.topic.id === p.topicId)!;
      const d = await write(lenient, style, k, p);
      if (d.text) out.push(newPost(lenient, k, d, Date.now()));
    }
    if (!out.length) throw new Error('Today’s topics are all in areas you chose never to post about. Try again later.');
    return out;
  },
  async postNow({ channelId, topicId }) {
    const c = await db.channels.get(channelId);
    if (!c) throw new Error('Choose a channel first.');
    const p = await prepare(c, Date.now(), { only: topicId, manual: true });
    if (!p) throw new Error('No topic is ready yet.');
    void tick();
    return p;
  },
  testWebhook: ({ channel }) => sendWebhook(channel, null),
};

export function listen() {
  chrome.runtime.onMessage.addListener((msg: { action?: keyof Actions; input?: unknown }, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg?.action || !(msg.action in handlers)) return false;
    void recover().then(() => (handlers[msg.action!] as (i: unknown) => Promise<unknown>)(msg.input))
      .then((data) => reply({ ok: true, data }), (e: Error) => reply({ ok: false, error: e instanceof NoAi || e.message ? e.message : 'Something went wrong.' }));
    return true;
  });
}
/** Used by the pages. Errors come back as readable messages. */
export async function call<K extends keyof Actions>(action: K, ...[input]: Actions[K]['in'] extends undefined ? [] : [Actions[K]['in']]): Promise<Actions[K]['out']> {
  const r = (await chrome.runtime.sendMessage({ action, input })) as { ok: boolean; data?: unknown; error?: string } | undefined;
  if (!r?.ok) throw new Error(r?.error ?? 'Autopost did not answer. Try again.');
  return r.data as Actions[K]['out'];
}
