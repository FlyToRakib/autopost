import type { Source, SourceKind } from '../types';

export const KINDS: Record<SourceKind, { label: string; everyMin: number; fastest: number }> = {
  facebook: { label: 'Facebook', everyMin: 0, fastest: 1 },
  rss: { label: 'News feed', everyMin: 5, fastest: 1 },
  news: { label: 'Google News', everyMin: 10, fastest: 1 },
  website: { label: 'Website', everyMin: 15, fastest: 1 },
  trends: { label: 'Google Trends', everyMin: 30, fastest: 5 },
};

export function toUrl(text: string): URL | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || !/^(https?:\/\/|[^/@]+\.[\p{L}]{2,})/iu.test(t)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    return u.hostname.includes('.') || u.hostname === 'localhost' ? u : null;
  } catch { return null; }
}
const on = (u: URL, host: string) => u.hostname === host || u.hostname.endsWith(`.${host}`);
const NOT_A_PAGE = new Set(['watch', 'reel', 'marketplace', 'gaming', 'events', 'login', 'home.php', 'messages', 'notifications', 'friends', 'bookmarks', 'story.php', 'photo', 'photo.php', 'share', 'help', 'policies', 'hashtag', 'search']);

/** The one address used for a Facebook page, group or profile, however the link was written. */
export function facebookTarget(text: string): { url: string; place: 'page' | 'group' | 'profile' } | null {
  const u = toUrl(text);
  if (!u || !(on(u, 'facebook.com') || on(u, 'fb.com'))) return null;
  const p = u.pathname.split('/').filter(Boolean);
  if (p[0] === 'groups') return p[1] ? { url: `https://www.facebook.com/groups/${p[1]}/?sorting_setting=CHRONOLOGICAL`, place: 'group' } : null;
  if (p[0] === 'profile.php') { const id = u.searchParams.get('id'); return id ? { url: `https://www.facebook.com/profile.php?id=${id}`, place: 'profile' } : null; }
  if ((p[0] === 'people' || p[0] === 'pages') && p[2]) return { url: `https://www.facebook.com/profile.php?id=${p[2]}`, place: 'page' };
  if (!p[0] || NOT_A_PAGE.has(p[0])) return null;
  return { url: `https://www.facebook.com/${p[0]}`, place: 'page' };
}

export const newsSearch = (words: string, lang: string, country: string) => {
  const locale = lang === 'en' ? `en-${country === 'BD' ? 'US' : country}` : lang;
  const region = lang === 'en' && country === 'BD' ? 'US' : country;
  const q = words.trim();
  return `https://news.google.com/rss${q ? `/search?q=${encodeURIComponent(q)}&` : '?'}hl=${locale}&gl=${region}&ceid=${region}:${lang}`;
};
export const trendsUrl = (country: string) => `https://trends.google.com/trending/rss?geo=${country}`;

/** Works out what the user pasted. Throws a message they can act on. */
export function detect(text: string, lang: string, country: string): Pick<Source, 'kind' | 'url' | 'place' | 'name'> {
  const t = text.trim();
  if (!t) throw new Error('Paste a link, or type words to search in the news.');
  const u = toUrl(t);
  if (!u) return { kind: 'news', url: newsSearch(t, lang, country), place: null, name: `News: ${t}` };
  if (on(u, 'facebook.com') || on(u, 'fb.com')) {
    const f = facebookTarget(t);
    if (!f) throw new Error('Use the link of a Facebook Page, group or profile, not of a single post or section.');
    return { kind: 'facebook', ...f, name: decodeURIComponent(new URL(f.url).pathname.split('/').filter(Boolean).pop() ?? 'Facebook') };
  }
  if (on(u, 'trends.google.com')) return { kind: 'trends', url: trendsUrl(country), place: null, name: `Google Trends ${country}` };
  const name = u.hostname.replace(/^www\./, '');
  if (on(u, 'news.google.com')) return { kind: 'news', url: u.toString(), place: null, name: 'Google News' };
  const feed = /\/(rss|feed|feeds|atom)\b|\.(rss|xml|atom)$/i.test(u.pathname);
  return { kind: feed ? 'rss' : 'website', url: u.toString(), place: null, name };
}

/** Host permission needed for a site, or null when it is built in. */
export function permissionFor(address: string): string | null {
  const u = toUrl(address);
  if (!u) return null;
  if (['facebook.com', 'news.google.com', 'trends.google.com'].some((h) => on(u, h))) return null;
  const host = u.hostname.replace(/^www\./, '');
  return /^[\d.]+$|^[^.]+$/.test(host) ? `*://${host}/*` : `*://*.${host}/*`;
}

export function newSource(d: Pick<Source, 'kind' | 'url' | 'place' | 'name'>, now = Date.now()): Source {
  return {
    ...d, id: `s_${crypto.randomUUID().slice(0, 12)}`, trust: d.kind === 'facebook' && d.place !== 'page' ? 'rumour' : 'normal', important: false,
    use: d.place === 'group' || d.place === 'profile' || d.kind === 'trends' ? 'trends' : 'facts', enabled: true, everyMin: 0, nextAt: now, lastReadAt: 0, lastFound: 0,
    failures: 0, health: 'new', message: '', normal: 0, normalSamples: 0, createdAt: now,
  };
}
