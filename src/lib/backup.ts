import { z } from 'zod';
import { db } from './db';
import { DEFAULTS, getSettings, saveSettings } from './settings';
import type { Channel, Source } from './types';

/** Settings, sources and channels, without any key, token or secret. */
export async function exportAll(): Promise<string> {
  const s = await getSettings();
  const api = Object.fromEntries(Object.entries(s.ai.api).map(([k, v]) => [k, { ...v, key: '' }]));
  return JSON.stringify({ app: 'autopost', version: 1, settings: { ...s, ai: { ...s.ai, api } }, sources: await db.sources.toArray(), channels: (await db.channels.toArray()).map((c) => ({ ...c, secret: '' })) }, null, 2);
}
const row = z.looseObject({ id: z.string().min(1), url: z.string(), name: z.string() });
const File = z.object({
  app: z.literal('autopost'), version: z.literal(1), settings: z.looseObject({}),
  sources: z.array(row.extend({ kind: z.enum(['facebook', 'rss', 'news', 'website', 'trends']) })), channels: z.array(row.extend({ type: z.enum(['page', 'page_api', 'group', 'profile', 'webhook']) })),
});
/** Brings a backup in. It starts paused, so nothing is posted by surprise. */
export async function importAll(text: string) {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('This is not an Autopost backup file.'); }
  const f = File.safeParse(raw);
  if (!f.success) throw new Error('This is not an Autopost backup file, or it is damaged.');
  const safe = (u: string) => u === '' || /^https?:\/\//i.test(u);
  if (![...f.data.sources, ...f.data.channels].every((x) => safe(x.url))) throw new Error('The file contains an address that is not allowed.');
  const known = Object.fromEntries(Object.entries(f.data.settings).filter(([k, v]) => k in DEFAULTS && typeof v === typeof DEFAULTS[k as keyof typeof DEFAULTS]));
  const old = await getSettings();
  await db.transaction('rw', db.sources, db.channels, async () => {
    for (const s of f.data.sources) await db.sources.put({ ...(s as unknown as Source), nextAt: Date.now() });
    for (const c of f.data.channels) {
      const have = await db.channels.get(c.id);
      const secret = have?.secret ?? '';
      const needs = (c.type === 'page_api') && !secret;
      await db.channels.put({ ...(c as unknown as Channel), secret, ...(needs && { enabled: false, health: 'problem', message: 'Add the Page access token again.' }) });
    }
  });
  const next = known as Partial<typeof old>;
  const api = { ...next.ai?.api };
  for (const [k, v] of Object.entries(old.ai.api)) if (v?.key) api[k as keyof typeof api] = v;
  await saveSettings({ ...next, ...(next.ai && { ai: { ...old.ai, ...next.ai, api } }), paused: true });
  return { sources: f.data.sources.length, channels: f.data.channels.length };
}
