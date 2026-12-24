/**
 * Functions that run inside a source's page. Chrome sends each one as text, so every
 * function must be self-contained: no imports, no outside variables.
 * They only read what the page has already loaded.
 */
import type { Collected } from '../types';

/** Facebook keeps loaded posts in a store with exact dates; the visible dates are scrambled. */
export function readFacebook(): Collected[] {
  let store: any;
  try {
    store = (window as any).require('CometRelayEnvironment').getStore().getSource();
  } catch {
    return [];
  }
  const get = (id?: string) => (id ? store.get(id) : undefined);
  const deref = (v: any) => (v?.__ref ? get(v.__ref) : v);
  const list = (v: any): any[] => (v?.__refs ?? []).map(get).filter(Boolean);
  const stories: any[] = store.getRecordIDs().map(get).filter((r: any) => r?.__typename === 'Story' && r.post_id && r.creation_time);
  // A shared post is loaded beside the post that shares it: skip the inner one.
  const inner = new Set(stories.map((s) => s.attached_story?.__ref).filter(Boolean));
  let posts = stories.filter((s) => !inner.has(s.__id) && !deref(s.sponsored_data));

  if (!location.pathname.startsWith('/groups/')) {
    // On a page or profile, keep the owner's posts and drop suggestions.
    const count: Record<string, number> = {};
    const owner = (s: any) => list(s.actors)[0]?.id ?? '';
    for (const s of posts) count[owner(s)] = (count[owner(s)] ?? 0) + 1;
    const main = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    posts = posts.filter((s) => owner(s) === main || deref(s.to)?.id === main);
  }

  const images = (story: any) => {
    const out: string[] = [];
    const seen = new Set<string>();
    const walk = (rec: any, depth: number) => {
      if (!rec || depth > 5 || seen.has(rec.__id) || out.length >= 10) return;
      seen.add(rec.__id);
      if (typeof rec.uri === 'string' && /fbcdn/.test(rec.uri) && (rec.width ?? 999) >= 200) out.push(rec.uri);
      for (const k in rec) {
        if (/^(__|feedback|owner|actors|story|creation_story|container_story)/.test(k)) continue;
        if (rec[k]?.__ref) walk(get(rec[k].__ref), depth + 1);
        else if (rec[k]?.__refs) list(rec[k]).forEach((r) => walk(r, depth + 1));
      }
    };
    for (const k in story) if (k.startsWith('attachments')) list(story[k]).forEach((a) => walk(a, 0));
    // The same photo is loaded in several sizes.
    const byFile = new Map(out.map((u) => [u.split('?')[0].split('/').pop(), u]));
    return [...byFile.values()];
  };
  const num = (v: any): number | undefined => {
    const r = deref(v);
    const n = typeof r === 'object' ? (r?.count ?? r?.total_count) : r;
    if (typeof n === 'number') return n;
    const m = typeof n === 'string' ? n.replace(/,/g, '').match(/^([\d.]+)\s*([KM])?$/) : null;
    return m ? Math.round(Number(m[1]) * (m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1)) : undefined;
  };

  return posts.map((s) => {
    const f = deref(s.feedback) ?? {};
    const field = (re: RegExp) => Object.keys(f).filter((k) => re.test(k)).map((k) => num(f[k])).find((n) => n !== undefined);
    const comments = Object.keys(f).filter((k) => k.startsWith('comment_rendering_instance')).map((k) => num(deref(f[k])?.comments)).find((n) => n !== undefined);
    const text = deref(s.message)?.text || deref(deref(s.attached_story)?.message)?.text || '';
    const engagement: Collected['engagement'] = {};
    const likes = field(/^(reaction_count|i18n_reaction_count|unified_reactors|reactors)/);
    const shares = field(/^(share_count|i18n_share_count)/);
    if (likes !== undefined) engagement.likes = likes;
    if (comments !== undefined) engagement.comments = comments;
    if (shares !== undefined) engagement.shares = shares;
    return {
      externalId: String(s.post_id),
      url: s.url || s.permalink_url || `https://www.facebook.com/${s.post_id}`,
      title: '',
      text,
      author: list(s.actors)[0]?.name ?? '',
      publishedAt: s.creation_time * 1000,
      images: images(s),
      engagement,
    };
  });
}

export function readWebsite(): Collected[] {
  const clean = (s?: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
  const found = new Map<string, Collected>();
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!/^https?:$/.test(a.protocol) || a.closest('nav, header:not(article header), footer, aside, [role=navigation]')) continue;
    if (a.hostname !== location.hostname) continue;
    const url = a.href.split('#')[0];
    if (url === location.href.split('#')[0]) continue;
    const card = a.closest('article, li, [class*="card" i], [class*="post" i], [class*="item" i], tr') ?? a;
    const heading = a.querySelector('h1,h2,h3,h4') ?? (a.closest('h1,h2,h3,h4') ? a : null);
    const title = clean((heading ?? a).textContent) || clean(a.getAttribute('title'));
    // Only links that read like headlines.
    if (/^\d+\s*(comments?|\w+ ago)$/i.test(title)) continue;
    if (!title || (!heading && title.length < 25)) continue;
    const old = found.get(url);
    if (old && old.title.length >= title.length) continue;
    const time = card.querySelector('time');
    const img = card.querySelector('img');
    const summary = clean(card.querySelector('p')?.textContent);
    found.set(url, {
      externalId: url,
      url,
      title: title.slice(0, 300),
      text: summary === title ? '' : summary,
      author: clean(card.querySelector('[rel=author], [class*="author" i]')?.textContent).slice(0, 100) || location.hostname,
      publishedAt: Date.parse(time?.getAttribute('datetime') ?? time?.textContent ?? card.textContent?.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, \d{4}\b/)?.[0] ?? '') || null,
      images: img?.src.startsWith('http') ? [img.src] : [],
      engagement: {},
    });
  }
  return [...found.values()];
}

/** Says whether the site is asking for a login or a security check. */
export function readWall(): 'login' | 'blocked' | '' {
  const path = location.pathname + location.search;
  if (/checkpoint|challenge|captcha|account\/access|\/sorry\//i.test(path)) return 'blocked';
  if (/\/(login|authwall|accounts\/login|i\/flow\/login|uas\/login)/i.test(path)) return 'login';
  if (document.querySelector('iframe[src*="captcha" i], iframe[src*="challenges.cloudflare.com"], #challenge-form')) return 'blocked';
  return document.querySelector('input[type="password"], [data-testid="loginButton"]') ? 'login' : '';
}

export const isHidden = () => document.hidden;

/** Moves down about one screen, whichever part of the page scrolls. Returns true at the bottom. */
export function scrollPage(amount: number) {
  const by = Math.round(innerHeight * amount);
  scrollBy(0, by);
  const inner = document.querySelector('main');
  const own = !!inner && inner.scrollHeight > inner.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(inner).overflowY);
  if (own) inner.scrollBy(0, by);
  const end = (e: Element, height: number) => e.scrollTop + height >= e.scrollHeight - 50;
  return end(document.scrollingElement ?? document.documentElement, innerHeight) && (!own || end(inner, inner.clientHeight));
}

/** Second Facebook reader, from what is visible, for when the page's own data cannot be read. */
export function readFacebookVisible(): Collected[] {
  const BN = '০১২৩৪৫৬৭৮৯';
  const num = (raw?: string | null) => {
    const m = (raw ?? '').replace(/[০-৯]/g, (d) => String(BN.indexOf(d))).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(K|M|হাজার|লাখ)?/i);
    return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, হাজার: 1e3, লাখ: 1e5 }[(m[2] ?? '').toLowerCase()] ?? 1)) : undefined;
  };
  const out: Collected[] = [];
  const boxes = [...document.querySelectorAll<HTMLElement>('[role="article"], [data-pagelet^="FeedUnit"], [aria-posinset]')].filter((b) => !b.parentElement?.closest('[role="article"], [aria-posinset]'));
  for (const b of boxes) {
    const link = [...b.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => /\/(posts|permalink|videos|reel)\/|story_fbid=|\/photo/.test(a.href));
    const text = [...b.querySelectorAll<HTMLElement>('[data-ad-comet-preview="message"], [data-ad-preview="message"], [data-ad-rendering-role="story_message"]')][0]?.innerText.trim() ?? '';
    const id = link?.href.match(/(?:posts|permalink|videos|reel)\/(?:[^/?]*\/)?(?:pfbid)?([\w]+)|story_fbid=(?:pfbid)?(\w+)|fbid=(\d+)/);
    const key = id?.[1] ?? id?.[2] ?? id?.[3];
    if (!key || !text) continue;
    const label = [...b.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? '');
    const body = b.innerText;
    const engagement: Collected['engagement'] = {};
    const likes = num(label.find((l) => /^(All reactions|Like|Reactions?)[: ]+[\d০-৯]/i.test(l))?.replace(/^\D+/, '')) ?? num(body.match(/All reactions:\s*([\d.,]+\s*[KM]?)/i)?.[1]);
    const comments = num(body.match(/([\d০-৯.,]+\s*(?:K|M|হাজার|লাখ)?)\s*(?:comments?|টি কমেন্ট|কমেন্ট)/i)?.[1]);
    const shares = num(body.match(/([\d০-৯.,]+\s*(?:K|M|হাজার|লাখ)?)\s*(?:shares?|বার শেয়ার|শেয়ার)/i)?.[1]);
    if (likes !== undefined) engagement.likes = likes;
    if (comments !== undefined) engagement.comments = comments;
    if (shares !== undefined) engagement.shares = shares;
    out.push({
      externalId: key, url: link!.href.split(/[?&](?:__cft__|__tn__)/)[0], title: '', text,
      author: b.querySelector('h2, h3, h4, strong')?.textContent?.trim() ?? '', publishedAt: null,
      images: [], engagement,
    });
  }
  return out;
}

/** What Facebook says this page is: used to name a source or channel and to check a target before posting. */
export function readIdentity(): { id: string; name: string; kind: 'page' | 'group' | 'profile' | ''; me: string; meName: string; canPost: boolean } {
  const html = document.documentElement.innerHTML;
  const one = (re: RegExp) => html.match(re)?.[1] ?? '';
  let me = '';
  let meName = '';
  try {
    const u = (window as any).require('CurrentUserInitialData');
    me = String(u.USER_ID ?? '');
    meName = String(u.NAME ?? '');
  } catch { /* Read from the page below. */ }
  if (!me || me === '0') me = one(/"USER_ID":"(\d+)"/);
  if (!meName) meName = one(/"USER_ID":"\d+"[^{}]*?"NAME":"([^"]+)"/);
  const group = location.pathname.startsWith('/groups/');
  const id = group ? one(/"groupID":"(\d+)"/) : one(/"(?:userID|pageID|delegate_page_id|profile_id)":"?(\d{5,})"?/);
  const isPage = !group && /"delegate_page":\{|"page_id":"\d+"|"category_name":"/.test(html);
  const title = document.title.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*[|–-]\s*Facebook\s*$/i, '').trim();
  const name = (document.querySelector('h1')?.textContent ?? '').replace(/\s*(Verified account|যাচাইকৃত অ্যাকাউন্ট)\s*$/i, '').trim() || title;
  return { id, name, kind: group ? 'group' : isPage ? 'page' : id ? 'profile' : '', me: me === '0' ? '' : me, meName, canPost: true };
}

/** Text on the page that means "stop now". */
export function readStop(): string {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].map((d) => d.innerText.slice(0, 800));
  const shell = document.querySelector('[role="main"], [role="feed"], [role="navigation"]');
  const scope = dialogs.length ? dialogs.join('\n') : shell ? '' : (document.body?.innerText ?? '').slice(0, 4000);
  if (/temporarily blocked|can.{0,6}t use this feature|going too fast/i.test(scope)) return 'slow';
  if (/confirm your identity|confirm (?:it.s|that it.s) you|enter the characters you see|security check|account (?:has been|is) (?:locked|restricted|suspended|disabled)/i.test(scope)) return 'blocked';
  return '';
}
