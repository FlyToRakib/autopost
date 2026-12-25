import Dexie, { type EntityTable } from 'dexie';
import type { Activity, AiCall, Channel, Goal, Item, Learning, Post, Snapshot, Source, Topic } from './types';

export const db = new Dexie('autopost') as Dexie & {
  sources: EntityTable<Source, 'id'>;
  items: EntityTable<Item, 'id'>;
  snapshots: EntityTable<Snapshot, 'id'>;
  topics: EntityTable<Topic, 'id'>;
  channels: EntityTable<Channel, 'id'>;
  goals: EntityTable<Goal, 'id'>;
  posts: EntityTable<Post, 'id'>;
  learnings: EntityTable<Learning, 'key'>;
  aiCalls: EntityTable<AiCall, 'id'>;
  activity: EntityTable<Activity, 'id'>;
};

db.version(1).stores({
  sources: 'id, kind, nextAt',
  items: 'id, sourceId, topicId, lastSeenAt',
  snapshots: '++id, itemId, at',
  topics: 'id, score, lastSeen',
  channels: 'id',
  posts: 'id, channelId, topicId, state, dueAt, publishedAt, createdAt',
  learnings: 'key, channelId',
  aiCalls: '++id, at',
  activity: '++id, at',
});
db.version(2).stores({ goals: 'id, channelId' });

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MIN = 60_000;

export async function log(level: Activity['level'], text: string) {
  await db.activity.add({ at: Date.now(), level, text });
}

export async function cleanUp(keepDays: number, now = Date.now()) {
  const old = now - keepDays * DAY;
  await db.transaction('rw', db.items, db.snapshots, db.topics, db.aiCalls, db.activity, async () => {
    await db.items.where('lastSeenAt').below(old).delete();
    await db.snapshots.where('at').below(old).delete();
    await db.topics.where('lastSeen').below(now - 90 * DAY).delete();
    await db.aiCalls.where('at').below(now - 30 * DAY).delete();
    await db.activity.where('at').below(now - 30 * DAY).delete();
  });
}

export async function deleteSource(id: string) {
  await db.transaction('rw', db.sources, db.items, db.snapshots, db.goals, async () => {
    // A goal that chose only this source keeps its choice and says that nothing is left to read.
    await db.goals.toCollection().modify((g) => { g.sourceIds = g.sourceIds.filter((x) => x !== id); });
    const ids = await db.items.where('sourceId').equals(id).primaryKeys();
    await db.snapshots.where('itemId').anyOf(ids).delete();
    await db.items.bulkDelete(ids);
    await db.sources.delete(id);
  });
}

/** Removes the channel and what was still waiting for it. Published posts stay as history. */
export async function deleteChannel(id: string) {
  await db.transaction('rw', db.channels, db.posts, db.learnings, db.goals, async () => {
    const goals = await db.goals.where('channelId').equals(id).primaryKeys();
    await db.goals.bulkDelete(goals);
    await db.learnings.where('channelId').anyOf(goals).delete();
    await db.channels.delete(id);
    await db.posts.where('channelId').equals(id).and((p) => ['scheduled', 'waiting_review'].includes(p.state)).delete();
    await db.learnings.where('channelId').equals(id).delete();
  });
}
/** Removes the goal and what was still waiting for it. Published posts stay as history. */
export async function deleteGoal(id: string) {
  await db.transaction('rw', db.goals, db.posts, db.learnings, async () => {
    await db.goals.delete(id);
    await db.posts.filter((p) => p.goalId === id && ['scheduled', 'waiting_review'].includes(p.state)).delete();
    await db.learnings.where('channelId').equals(id).delete();
  });
}
