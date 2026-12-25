import { XMLParser } from 'fast-xml-parser';
import type { Collected } from '../types';

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const str = (v: any): string => (v == null ? '' : typeof v === 'object' ? str(v['#text'] ?? '') : String(v)).trim();
const date = (v: any) => Date.parse(str(v)) || null;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', zwnj: '\u200c', zwj: '\u200d', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const decode = (s: string) =>
  s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
export const plain = (html: string) =>
  decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** RSS 2.0, RSS 1.0 and Atom. */
export function parseFeed(xml: string): Collected[] {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml);
  const root = doc.rss?.channel ?? doc['rdf:RDF'] ?? doc.feed;
  if (root == null) throw new Error('This link is not an RSS or Atom feed.');
  return arr<any>(root.item ?? doc['rdf:RDF']?.item ?? root.entry)
    .map((e) => {
      const group = e['media:group'] ?? {};
      const links = arr<any>(e.link);
      const url = str(links.find((l) => l?.['@rel'] === 'alternate')?.['@href'] ?? links[0]?.['@href'] ?? links[0]);
      const body = str(e['content:encoded'] ?? e.description ?? e.summary ?? e.content ?? group['media:description']);
      const stats = group['media:community'] ?? {};
      const media = [e['media:content'], e['media:thumbnail'], group['media:thumbnail'], e.enclosure].flatMap((m) => arr<any>(m));
      const images = media
        .filter((m) => m?.['@url'] && !/^(video|audio)/.test(m['@type'] ?? ''))
        .map((m) => String(m['@url']));
      const inline = decode(body).match(/<img[^>]+src=["'](https?:[^"']+)/i)?.[1];
      if (!images.length && inline) images.push(inline);
      return {
        externalId: str(e['yt:videoId'] ?? e.guid ?? e.id) || url,
        url,
        title: plain(decode(str(e.title))),
        text: plain(decode(body)),
        author: str(e['dc:creator'] ?? arr<any>(e.author)[0]?.name ?? e.source ?? e.author),
        publishedAt: date(e.pubDate ?? e.published ?? e['dc:date'] ?? e.updated),
        images: [...new Set(images)],
        engagement: {
          ...(stats['media:statistics'] && { views: Number(stats['media:statistics']['@views']) }),
          ...(stats['media:starRating'] && { likes: Number(stats['media:starRating']['@count']) }),
        },
      };
    })
    .filter((i) => i.url);
}

/** Public requests never carry the user's cookies. */
export async function get(url: string) {
  const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30_000) }).catch(() => {
    throw new Error(`Could not reach ${new URL(url).hostname}.`);
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered with error ${res.status}.`);
  return res.text();
}

export async function collectFeed(url: string): Promise<Collected[]> {
  const body = await get(url);
  if (/<(rss|feed|rdf:RDF)[\s>]/.test(body.slice(0, 2000))) return parseFeed(body);
  // A normal page: use the feed it advertises.
  const link = body.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i)?.[0].match(/href=["']([^"']+)/i)?.[1];
  if (!link) throw new Error('No news feed found on this site. ');
  return parseFeed(await get(new URL(decode(link), url).toString()));
}


/** Searches people make now, with the news behind them. */
export function parseTrends(xml: string): { query: string; news: string[] }[] {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false }).parse(xml);
  return arr<any>(doc.rss?.channel?.item).map((e) => ({
    query: plain(str(e.title)),
    news: arr<any>(e['ht:news_item']).map((n) => plain(str(n['ht:news_item_title']))).filter(Boolean),
  })).filter((t) => t.query);
}
