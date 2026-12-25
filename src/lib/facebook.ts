import { between } from './pace';
import { HOUR, log } from './db';
import { notify } from './notify';
import { getSettings, getState, saveState, type Reading } from './settings';
import * as page from './sources/page';
import { sleep } from './async';
import { inject, installHelpers, loadScript, openLane, run, showIfAway, withWindow } from './window';
import type { FillResult, SubmitCode } from '@/facebook/composer';
import type { Channel, Collected } from './types';

const DAY = 24 * HOUR;
export class Stopped extends Error {}
export class Paused extends Error { constructor() { super('Autopost is paused.'); } }

/** Facebook showed a warning: stop all Facebook work, and for how long. */
export async function stopFacebook(kind: 'slow' | 'login' | 'blocked') {
  const now = Date.now();
  const { strikes: old } = await getState();
  const strikes = old.filter((t) => now - t < 7 * DAY);
  const hours = kind === 'slow' ? [6, 24][strikes.length] : undefined;
  const reason = kind === 'login' ? 'Facebook asks you to sign in.' : kind === 'blocked' ? 'Facebook shows a security check.' : hours ? `Facebook asked to slow down. Facebook work rests for ${hours} hours.` : 'Facebook asked to slow down for the third time this week.';
  await saveState({ stopUntil: hours ? now + hours * HOUR : -1, stopReason: reason, strikes: kind === 'slow' ? [...strikes, now] : strikes });
  await log('bad', `${reason} ${hours ? '' : 'Facebook work waits for you.'}`.trim());
  await notify('facebook', 'Facebook needs attention', reason);
  throw new Stopped(reason);
}
export async function facebookOpen(now = Date.now()): Promise<boolean> {
  const { stopUntil } = await getState();
  return stopUntil === 0 || (stopUntil > 0 && stopUntil <= now);
}
export const resumeFacebook = () => saveState({ stopUntil: 0, stopReason: '' });

const checkPause = async () => { if ((await getSettings()).paused) throw new Paused(); };

async function open(url: string, settle: [number, number], again = false): Promise<number> {
  await checkPause();
  // `again`: the user asks to look once more after signing in. A rest that Facebook asked for is still kept.
  if (!(await facebookOpen()) && !(again && (await getState()).stopUntil === -1)) throw new Stopped((await getState()).stopReason);
  const tabId = await openLane('fb', url);
  await sleep(between(settle) * 1000);
  const wall = await run(tabId, page.readWall);
  if (wall === 'blocked') await stopFacebook('blocked');
  const stop = await run(tabId, page.readStop);
  if (stop) await stopFacebook(stop as 'slow' | 'blocked');
  // Public pages show a login form beside the posts; that is a wall only when nothing else is there.
  if (wall === 'login' && !(await run(tabId, page.readFacebook)).length && !(await run(tabId, page.readFacebookVisible)).length) await stopFacebook('login');
  return tabId;
}
const read = async (tabId: number): Promise<Collected[]> => {
  const posts = await run(tabId, page.readFacebook);
  return posts?.length ? posts : ((await run(tabId, page.readFacebookVisible)) ?? []);
};

/** One visit: open, read, scroll a few screens at reading speed, stop when nothing is new. */
export function visit(url: string, r: Reading, known: (id: string) => boolean): Promise<{ posts: Collected[]; identity: Awaited<ReturnType<typeof identify>> }> {
  return withWindow(async () => {
    const tabId = await open(url, r.settleSec);
    const identity = await run(tabId, page.readIdentity);
    const all = new Map<string, Collected>();
    const screens = Math.round(between(r.screens));
    const end = Date.now() + 4 * 60_000;
    let quiet = 0;
    for (let i = 0; i < screens && Date.now() < end; i++) {
      if (i) {
        await run(tabId, page.scrollPage, between([0.8, 1.2]));
        await sleep(between(r.scrollSec) * 1000);
        await checkPause();
      }
      const batch = await read(tabId);
      const fresh = batch.filter((p) => !all.has(p.externalId));
      for (const p of batch) all.set(p.externalId, p);
      if (!fresh.length && all.size) { if (++quiet >= 2) break; } else quiet = 0;
      // Everything new on this screen is older than two days: no reason to go further.
      if (i && fresh.length && fresh.every((p) => known(p.externalId) || (p.publishedAt && Date.now() - p.publishedAt > 2 * DAY))) break;
      if (!all.size && (await run(tabId, page.isHidden))) await showIfAway(tabId);
    }
    return { posts: [...all.values()], identity };
  });
}
export async function identify(url: string, again = false): Promise<ReturnType<typeof page.readIdentity>> {
  const { reading } = await getSettings();
  return withWindow(async () => {
    const tabId = await open(url, reading.settleSec, again);
    const who = await run(tabId, page.readIdentity);
    if (who.me) { await saveState({ account: { id: who.me, name: who.meName } }); if (again) await resumeFacebook(); }
    return who;
  });
}

export const composerUrl = (c: Channel) => (c.type === 'page' ? `https://business.facebook.com/latest/composer/?asset_id=${c.targetId}` : c.url);

export type PublishOutcome = { state: 'sent' | 'pending' | 'unknown' } | { state: 'failed'; message: string; channel?: boolean; clicked?: boolean };
const SAY: Record<Exclude<FillResult['code'], 'OK'>, string> = {
  NO_FORM: 'The post form was not found. You may not be allowed to post here, or Facebook changed its page.',
  DRAFT: 'There is already an unfinished post in the form, so Autopost left it alone.',
  TEXT: 'The text could not be entered exactly, so nothing was posted.',
  NO_BUTTON: 'The Post button was not ready, so nothing was posted.',
  PAUSED: 'Paused before posting.',
  AUDIENCE: 'The form is set to “Only me”. Change the audience on Facebook first.',
};

/**
 * Posts through the browser. `beforeClick` saves the state first: if anything breaks after it,
 * the post is looked for and never sent a second time.
 */
export function publish(c: Channel, text: string, beforeClick: () => Promise<boolean>): Promise<PublishOutcome> {
  return withWindow(async () => {
    const { reading } = await getSettings();
    const tabId = await open(composerUrl(c), reading.settleSec);
    if (c.type === 'page') {
      const at = await run(tabId, () => new URLSearchParams(location.search).get('asset_id') ?? '');
      if (at !== c.targetId) return { state: 'failed', message: 'Business Suite opened a different Page, so nothing was posted. Check that this account manages the Page.', channel: true };
    } else {
      const who = await run(tabId, page.readIdentity);
      if (!who.id || who.id !== c.targetId) return { state: 'failed', message: 'Facebook opened a different place than expected, so nothing was posted.', channel: true };
      if (c.type === 'profile' && who.me !== c.targetId) return { state: 'failed', message: 'Facebook is signed in to a different profile, so nothing was posted.', channel: true };
    }
    await loadScript(tabId, '/fb-post.js', '__autopostPost');
    const call = <T>(name: 'fill' | 'submit') => inject<T>({ target: { tabId }, func: (n: string, t: string) => (globalThis as any).__autopostPost[n](t), args: [name, text] }, name === 'fill' ? 240_000 : 120_000);
    if (await run(tabId, page.isHidden)) await showIfAway(tabId);
    await installHelpers(tabId, false);
    const filled = await call<FillResult>('fill');
    if (!filled) return { state: 'failed', message: 'The page changed while the post was being entered.' };
    if (filled.code !== 'OK') return { state: 'failed', message: SAY[filled.code], channel: ['NO_FORM', 'AUDIENCE'].includes(filled.code) };
    if (!(await beforeClick())) return { state: 'failed', message: SAY.PAUSED };
    const sent = await call<SubmitCode>('submit').catch(() => undefined);
    if (sent === 'SLOW' || sent === 'BLOCKED') { await stopFacebook(sent === 'SLOW' ? 'slow' : 'blocked').catch(() => undefined); return { state: 'unknown' }; }
    if (sent === 'NO_BUTTON') return { state: 'failed', message: SAY.NO_BUTTON };
    if (sent === 'REMOVED') return { state: 'failed', message: 'Facebook removed the post because of its rules.', channel: true, clicked: true };
    return { state: sent === 'SENT' ? 'sent' : sent === 'PENDING' ? 'pending' : 'unknown' };
  });
}
/** Is this text waiting for an admin of the group? */
export function pendingInGroup(c: Channel, start: string): Promise<boolean> {
  return withWindow(async () => {
    const { reading } = await getSettings();
    const tabId = await open(`https://www.facebook.com/groups/${c.targetId}/my_pending_content`, reading.settleSec);
    return run(tabId, (s: string) => document.body.innerText.replace(/\s+/g, ' ').includes(s), start);
  });
}
