import { ALL_DAYS } from './settings';
import { toUrl } from './sources';
import { similarity } from './text';
import type { Channel, ChannelType, Collected, Post } from './types';

const GRAPH = 'https://graph.facebook.com/v27.0';

export function newChannel(type: ChannelType, d: Pick<Channel, 'name' | 'url' | 'targetId' | 'secret'>, now = Date.now()): Channel {
  return {
    ...d, id: `c_${crypto.randomUUID().slice(0, 12)}`, type, enabled: true, postsPerDay: type === 'profile' ? 2 : type === 'group' ? 1 : 4,
    when: 'ai', times: ['09:00', '13:00', '20:00'], from: '08:00', to: '23:00', days: ALL_DAYS, gapMin: 0, gapMax: 0, busyFrom: '', busyTo: '',
    minScore: 60, postsPerTopic: 1, cooldownHours: 24, breaking: true, slowStartDays: type === 'webhook' ? 0 : 7, fill: false, style: null,
    nextSlotAt: 0, createdAt: now, health: 'new', message: '', failures: 0,
  };
}
export const usesBrowser = (c: Pick<Channel, 'type'>) => c.type === 'page' || c.type === 'group' || c.type === 'profile';

/** Our post among those read from the page: the wording decides, the time must fit. */
export function findPost(p: Pick<Post, 'text' | 'submittedAt' | 'externalId'>, posts: Collected[]): Collected | undefined {
  if (p.externalId) return posts.find((x) => x.externalId === p.externalId);
  return posts.find((x) => (!x.publishedAt || x.publishedAt > p.submittedAt - 10 * 60_000) && x.text.length > 10 && similarity(x.text, p.text, true) > 0.85);
}

/** HMAC-SHA256 of "<timestamp>.<body>", as hex. */
export async function sign(secret: string, timestamp: number, body: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${body}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sends a finished post to another application. The same post always has the same id, so a repeat is easy to spot. */
export async function sendWebhook(c: Channel, p: Post | null) {
  const u = toUrl(c.url);
  if (!u || (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error('Use a webhook address that starts with https://');
  const body = JSON.stringify(p
    ? { event: 'post.ready', id: p.id, channel: c.name, text: p.text, topic: p.topicLabel, category: p.category, angle: p.angle, emotion: p.emotion, score: p.score, reason: p.reason, sources: p.facts.map((f) => ({ source: f.source, url: f.url })), createdAt: new Date(p.createdAt).toISOString() }
    : { event: 'test', id: 'test', channel: c.name, text: 'If you can read this, the connection works.' });
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Autopost-Id': p?.id ?? 'test' };
  if (c.secret) { const t = Math.floor(Date.now() / 1000); headers['X-Autopost-Signature'] = `t=${t},v1=${await sign(c.secret, t, body)}`; }
  const res = await fetch(u, { method: 'POST', headers, body, credentials: 'omit', signal: AbortSignal.timeout(20_000) }).catch((e: Error) => {
    throw new Error(e.name === 'TimeoutError' ? 'The webhook did not answer within 20 seconds.' : 'Could not reach the webhook address.');
  });
  if (!res.ok) throw new Error(`The webhook answered with error ${res.status}.`);
}

/* ---------- Official Pages API ---------- */

export class ApiError extends Error { constructor(message: string, readonly sure: boolean, readonly token = false) { super(message); } }
async function graph<T>(path: string, token: string, body?: Record<string, string>): Promise<T> {
  // The token goes in a header, never in the address.
  const res = await fetch(`${GRAPH}/${path}`, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body), credentials: 'omit', signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new ApiError('Could not reach Facebook.', false); });
  const data = (await res.json().catch(() => null)) as (T & { error?: { message?: string; code?: number } }) | null;
  if (!res.ok || !data || data.error) {
    const code = data?.error?.code;
    if (code === 190) throw new ApiError('The Page access token has expired or is not valid. Add a new one.', true, true);
    if (code === 200 || code === 10) throw new ApiError('The token may not post to this Page. It needs the pages_manage_posts permission.', true, true);
    // A server error may come after the post was created.
    throw new ApiError(data?.error?.message ?? `Facebook answered with error ${res.status}.`, res.status < 500);
  }
  return data;
}
export const pageInfo = (token: string) => graph<{ id: string; name: string; link?: string }>('me?fields=id,name,link', token);
export const postToPage = (c: Channel, text: string) => graph<{ id: string }>(`${c.targetId}/feed`, c.secret, { message: text });
export const pageFeed = async (c: Channel): Promise<Collected[]> =>
  (await graph<{ data: { id: string; message?: string; created_time: string; permalink_url?: string }[] }>(`${c.targetId}/feed?fields=id,message,created_time,permalink_url&limit=10`, c.secret)).data
    .map((x) => ({ externalId: x.id, url: x.permalink_url ?? '', title: '', text: x.message ?? '', author: '', publishedAt: Date.parse(x.created_time), images: [], engagement: {} }));
export async function pageResult(c: Channel, id: string) {
  const r = await graph<{ reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } }>(`${id}?fields=reactions.summary(true).limit(0),comments.summary(true).limit(0),shares`, c.secret);
  return { likes: r.reactions?.summary?.total_count ?? 0, comments: r.comments?.summary?.total_count ?? 0, shares: r.shares?.count ?? 0 };
}
