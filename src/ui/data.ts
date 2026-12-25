import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { activeMode, getSettings, getState, saveSettings, type Settings, type State } from '@/lib/settings';
import type { Channel, Post, PostKind, PostState, Source, Stage } from '@/lib/types';
import { toast, type Tone } from './kit';

function useStored<T>(key: string, read: () => Promise<T>): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    const load = () => void read().then(setV);
    const on = (c: Record<string, unknown>) => { if (key in c) load(); };
    load();
    chrome.storage.local.onChanged.addListener(on);
    return () => chrome.storage.local.onChanged.removeListener(on);
  }, [key]);
  return v;
}
export const useSettings = () => useStored<Settings>('settings', getSettings);
export const useEngine = () => useStored<State>('state', getState);
export const useLive = useLiveQuery;

/** Every change saves by itself and can be undone. */
export async function change(patch: Partial<Settings>, say = 'Saved') {
  const old = await getSettings();
  await saveSettings(patch);
  const back = Object.fromEntries(Object.keys(patch).map((k) => [k, old[k as keyof Settings]])) as Partial<Settings>;
  toast(say, () => void saveSettings(back));
}
export async function changeChannel(c: Channel, patch: Partial<Channel>) {
  await db.channels.update(c.id, { ...patch, ...('nextSlotAt' in patch ? {} : { nextSlotAt: 0 }) });
  toast('Saved', () => void db.channels.update(c.id, Object.fromEntries(Object.keys(patch).map((k) => [k, c[k as keyof Channel]])) as Partial<Channel>));
}
export async function changeSource(s: Source, patch: Partial<Source>) {
  await db.sources.update(s.id, patch);
  toast('Saved', () => void db.sources.update(s.id, Object.fromEntries(Object.keys(patch).map((k) => [k, s[k as keyof Source]])) as Partial<Source>));
}

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const day = (at: number, now = Date.now()) => {
  const d = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : new Date(at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};
export function ago(at: number, now = Date.now()) {
  const m = Math.round((now - at) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
export function within(at: number, now = Date.now()) {
  const m = Math.round((at - now) / 60_000);
  return m < 1 ? 'now' : m < 60 ? `in ${m} min` : m < 720 ? `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${day(at, now)} at ${clock(at)}`;
}
export function span(min: number) {
  const m = Math.round(min);
  return m < 90 ? `${Math.max(1, m)} minute${m > 1 ? 's' : ''}` : `${(Math.round(m / 30) / 2).toString()} hours`;
}
export const number = (n: number) => n.toLocaleString();

export const STATE: Record<PostState, [Tone, string]> = {
  waiting_review: ['warn', 'Needs your OK'], scheduled: ['accent', 'Next'], submitting: ['accent', 'Posting'], uncertain: ['accent', 'Checking'],
  published: ['good', 'Published'], pending_approval: ['warn', 'Waiting for group admin'], practice: ['mute', 'Practice, not posted'],
  dropped: ['mute', 'Did not pass checks'], expired: ['mute', 'Skipped'], rejected: ['mute', 'Not accepted'], needs_attention: ['bad', 'Needs attention'],
};
export const STAGE: Record<Stage, [Tone, string]> = { emerging: ['accent', 'New'], rising: ['good', 'Rising'], peak: ['warn', 'At its peak'], fading: ['mute', 'Fading'] };
export const TYPE: Record<Channel['type'], string> = { page: 'Facebook Page', page_api: 'Facebook Page (official API)', group: 'Facebook Group', profile: 'Facebook profile', webhook: 'Webhook' };
export const KIND: Record<PostKind, string> = { normal: 'Normal posts', funny: 'Funny posts', prediction: 'Predictions' };
export const NEXT: PostState[] = ['waiting_review', 'scheduled', 'submitting', 'uncertain', 'pending_approval', 'needs_attention'];
export const DONE: PostState[] = ['published', 'practice'];
export const SKIPPED: PostState[] = ['dropped', 'expired', 'rejected'];
export const whenOf = (p: Post) => p.publishedAt || p.dueAt;

export interface Status { tone: Tone; word: string; note: string }
export function statusOf(s: Settings, st: State): Status {
  if (!s.setupDone) return { tone: 'mute', word: 'Not started', note: 'Finish setup to begin.' };
  if (s.paused) return { tone: 'warn', word: 'Paused', note: 'Nothing is read or posted.' };
  if (st.stopUntil === -1 || st.stopUntil > Date.now()) return { tone: 'bad', word: 'Needs attention', note: st.stopReason };
  const m = activeMode(s);
  if (m === 'practice') return { tone: 'accent', word: 'Practice', note: 'Everything runs, but nothing is published.' };
  return { tone: 'good', word: 'Running', note: m === 'review' ? 'You approve each post.' : 'Posts go out by themselves.' };
}
export function ask(origins: string[]): Promise<boolean> {
  return origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true);
}
