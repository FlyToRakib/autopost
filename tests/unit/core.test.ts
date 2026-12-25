import { describe, expect, it } from 'vitest';
import { evaluate, flagsOf, guard, type GuardInput } from '@/lib/guard';
import { capacity, forecast, nextSlot, targetToday, windowAt, windowMinutes } from '@/lib/pace';
import { DEFAULT_STYLE, DEFAULTS } from '@/lib/settings';
import { detect, facebookTarget, newSource, permissionFor } from '@/lib/sources';
import { parseFeed, parseTrends } from '@/lib/sources/feeds';
import { languageOf, numbersIn, parseCount, similarity, tokensOf } from '@/lib/text';
import { assign, itemTokens, learnNormal, score, voicesOf } from '@/lib/trends';
import { newChannel } from '@/lib/channels';
import type { Item, Source, Topic } from '@/lib/types';

const NOW = new Date(2026, 11, 24, 14, 0).getTime();
const H = 3_600_000;
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };

describe('text', () => {
  it('reads Bangla and English numbers the same way', () => {
    expect(numbersIn('ভাড়া ৩০ টাকা, আগে ছিল ২৫ টাকা')).toEqual(numbersIn('30 and 25'));
    expect(numbersIn('1,50,000 people')).toEqual(['150000']);
  });
  it('reads counts', () => { expect(parseCount('1.2K')).toBe(1200); expect(parseCount('৩.৫ হাজার')).toBe(3500); });
  it('knows the language', () => { expect(languageOf('আজ বাসের ভাড়া বেড়েছে')).toBe('bn'); expect(languageOf('Bus fares rose today')).toBe('en'); });
  it('finds near copies', () => {
    expect(similarity('Bus fare rises to 30 taka in Dhaka from Sunday', 'Bus fare rises to 30 taka in Dhaka from Sunday morning')).toBeGreaterThan(0.6);
    expect(similarity('Bus fare rises to 30 taka in Dhaka', 'Cricket team wins final match in Mumbai')).toBeLessThan(0.2);
  });
  it('keeps Bangla words whole', () => expect(tokensOf('মেট্রোরেল ভাড়া').length).toBe(2));
});

describe('timing', () => {
  const r = DEFAULTS.reading;
  it('handles windows over midnight and all day', () => {
    expect(windowMinutes('22:00', '02:00')).toBe(240);
    expect(windowMinutes('08:00', '08:00')).toBe(1440);
    const w = windowAt({ from: '22:00', to: '02:00', days: [0, 1, 2, 3, 4, 5, 6] }, new Date(2026, 11, 24, 1, 0).getTime());
    expect(w?.open).toBe(true);
  });
  it('is closed on days that are off', () => expect(windowAt({ from: '08:00', to: '20:00', days: [(new Date(NOW).getDay() + 1) % 7] }, NOW)?.open).toBe(false));
  it('keeps the same random start all day', () => {
    const a = windowAt(r, NOW, 30)!;
    expect(windowAt(r, NOW + H, 30)).toEqual(a);
    expect(a.start).toBeGreaterThanOrEqual(new Date(2026, 11, 24, 7, 0).getTime());
  });
  it('gives the plan\'s numbers', () => {
    const f = forecast(r, 10);
    expect(f.visits).toBeGreaterThan(130);
    expect(f.visits).toBeLessThan(200);
    expect(forecast({ ...r, pace: 'custom', minGap: 1, maxGap: 1, limit: 0 }, 10).gap).toBeGreaterThan(1.5);
    expect(capacity(200, 100, r)).toBeLessThan(0.6);
  });
  it('fits 100 posts in one day', () => {
    const c = { ...newChannel('page', { name: '', url: '', targetId: '', secret: '' }, NOW), postsPerDay: 100, slowStartDays: 0, from: '08:00', to: '23:00' };
    let t = new Date(2026, 11, 24, 8, 0).getTime();
    const end = new Date(2026, 11, 24, 23, 0).getTime();
    let n = 0;
    while (n < 500) { const at = nextSlot(c, t, t, () => 0.5); if (!at || at >= end) break; expect(at).toBeGreaterThan(t); t = at; n++; }
    expect(n).toBeGreaterThanOrEqual(98);
  });
  it('uses fixed times', () => {
    const c = { ...newChannel('page', { name: '', url: '', targetId: '', secret: '' }, NOW), when: 'fixed' as const, times: ['09:00', '20:00'] };
    expect(new Date(nextSlot(c, 0, NOW)!).getHours()).toBe(20);
    expect(new Date(nextSlot(c, nextSlot(c, 0, NOW)!, NOW)!).getDate()).toBe(25);
  });
  it('waits for the next window when closed', () => {
    const c = newChannel('page', { name: '', url: '', targetId: '', secret: '' }, NOW);
    const at = nextSlot(c, 0, new Date(2026, 11, 24, 3, 0).getTime(), seq(0.1))!;
    expect(new Date(at).getHours()).toBe(8);
  });
  it('starts new channels slowly', () => {
    const c = { postsPerDay: 40, slowStartDays: 7, createdAt: NOW };
    expect(targetToday(c, NOW)).toBe(5);
    expect(targetToday(c, NOW + 8 * 24 * H)).toBe(40);
  });
});

describe('sources', () => {
  it('understands Facebook links', () => {
    expect(facebookTarget('facebook.com/prothomalo?ref=x')?.url).toBe('https://www.facebook.com/prothomalo');
    expect(facebookTarget('https://m.facebook.com/groups/123/posts/9')?.place).toBe('group');
    expect(facebookTarget('https://www.facebook.com/profile.php?id=55')?.place).toBe('profile');
    expect(facebookTarget('https://www.facebook.com/watch')).toBeNull();
    expect(facebookTarget('https://facebook.com.evil.example/x')).toBeNull();
  });
  it('tells kinds apart', () => {
    expect(detect('বাজেট ২০২৬', 'bn', 'BD').kind).toBe('news');
    expect(detect('https://example.com/rss.xml', 'bn', 'BD').kind).toBe('rss');
    expect(detect('www.example.com', 'bn', 'BD').kind).toBe('website');
    expect(() => detect('https://www.facebook.com/marketplace', 'bn', 'BD')).toThrow();
  });
  it('asks permission only for other sites', () => { expect(permissionFor('https://news.google.com/rss')).toBeNull(); expect(permissionFor('https://www.example.com/a')).toBe('*://*.example.com/*'); });
  it('never uses private places as facts', () => expect(newSource(detect('https://www.facebook.com/groups/1', 'bn', 'BD')).use).toBe('trends'));
  it('reads feeds and trends', () => {
    const f = parseFeed('<rss><channel><item><title>Bus &amp; rail</title><link>https://a.example/1</link><guid>g1</guid><pubDate>Thu, 24 Dec 2026 08:00:00 GMT</pubDate><description>&lt;p&gt;Hello&lt;/p&gt;</description><source url="https://b.example">The Paper</source></item></channel></rss>');
    expect(f[0]).toMatchObject({ externalId: 'g1', title: 'Bus & rail', text: 'Hello', author: 'The Paper' });
    expect(parseTrends('<rss xmlns:ht="x"><channel><item><title>cricket</title><ht:news_item><ht:news_item_title>Final today</ht:news_item_title></ht:news_item></item></channel></rss>')).toEqual([{ query: 'cricket', news: ['Final today'] }]);
  });
});

const item = (id: string, sourceId: string, title: string, o: Partial<Item> = {}): Item => {
  const i = { id, sourceId, externalId: id, url: `https://x.example/${id}`, title, text: '', author: '', publishedAt: NOW - H, images: [], engagement: {}, firstSeenAt: NOW - H, lastSeenAt: NOW, topicId: null, tokens: [] as string[], ...o };
  i.tokens = itemTokens(i);
  return i;
};
describe('trends', () => {
  const list = [
    item('1', 'a', 'Bus fare in Dhaka rises to 30 taka from Sunday'), item('2', 'b', 'Dhaka bus fare increase starts Sunday, passengers angry'), item('3', 'c', 'New bus fare: Dhaka passengers will pay 30 taka'),
    item('4', 'a', 'Bangladesh win the cricket final against India'), item('5', 'b', 'Cricket final: Bangladesh beat India by 5 wickets'), item('6', 'c', 'Exam results of SSC will be published on Monday'),
  ];
  it('groups the same story and keeps others apart', () => {
    const topics = assign(list, [], list, NOW);
    expect(list[0].topicId).toBe(list[1].topicId);
    expect(list[0].topicId).toBe(list[2].topicId);
    expect(list[3].topicId).toBe(list[4].topicId);
    expect(new Set(list.map((i) => i.topicId)).size).toBe(3);
    expect(topics).toHaveLength(3);
  });
  it('counts copied text as one voice', () => {
    const t = 'The government said that the new bus fare will be 30 taka from Sunday in all routes';
    expect(voicesOf([item('a', 'a', t), item('b', 'b', t), item('c', 'c', `${t}.`)])).toBe(1);
  });
  it('scores a wide, fast story above a quiet one and stays in 0 to 100', () => {
    const topics = assign(list, [], list, NOW);
    const src = new Map(['a', 'b', 'c'].map((id) => [id, { id, normal: 100, normalSamples: 10 } as Source]));
    const run = (t: Topic, l: Item[], fast: boolean) => score(t, { items: l, sources: src, searches: [], trendsOn: false, now: NOW, snaps: new Map(l.map((i) => [i.id, [{ itemId: i.id, at: NOW, total: fast ? 900 : 5, likes: 0, comments: 0, shares: 0 }]])) });
    const e = { likes: 300, comments: 200, shares: 50 };
    const big = run(topics.find((t) => t.id === list[0].topicId)!, list.slice(0, 3).map((i) => ({ ...i, engagement: e })), true);
    const small = run(topics.find((t) => t.id === list[5].topicId)!, [{ ...list[5], engagement: { likes: 2, comments: 0, shares: 0 } }], false);
    expect(big.score).toBeGreaterThan(65);
    expect(small.score).toBeLessThan(45);
    expect(big.score).toBeLessThanOrEqual(100);
  });
  it('learns a slow average', () => { let s = { normal: 0, normalSamples: 0 }; for (let i = 0; i < 20; i++) s = learnNormal(s, 10); expect(s.normal).toBeCloseTo(10); });
});

describe('guard', () => {
  const facts = [{ text: 'Bus fare rises from 25 to 30 taka from Sunday, says the Road Transport Authority.', source: 'A', trusted: true, url: 'https://a.example/1' }];
  const text = 'Bus fare is now 30 taka instead of 25. For someone who rides twice a day, five more taka on each trip is not a small thing. The money leaves the same pocket that pays for rice and school books. How will this change your month?';
  const base: GuardInput = { text, calc: [], facts, flags: [], voices: 2, angle: 'question', emotion: 'concern', style: { ...DEFAULT_STYLE, language: 'English' }, earlier: [], sourceTexts: [facts[0].text], now: NOW };
  const bad = (o: Partial<GuardInput>) => guard({ ...base, ...o }).filter((c) => !c.ok).map((c) => c.name);
  it('accepts a clean post', () => expect(bad({})).toEqual([]));
  it('finds a number that no source gives', () => expect(bad({ text: text.replace('30', '45') })).toEqual(['Facts']));
  it('accepts a number it can work out, and refuses a wrong sum', () => {
    const t = `${text} That is 260 taka more a month.`;
    expect(bad({ text: t })).toEqual(['Facts']);
    expect(bad({ text: t, calc: [{ value: '260', formula: '(30-25)*2*26' }] })).toEqual([]);
    expect(bad({ text: t, calc: [{ value: '260', formula: '(30-25)*2*30' }] })).toEqual(['Facts']);
    expect(bad({ text: t, calc: [{ value: '260', formula: '260' }] })).toEqual(['Facts']);
  });
  it('finds invented names and quotes', () => {
    expect(bad({ text: `${text} John Carter agrees.` })).toEqual(['Facts']);
    expect(bad({ text: `${text} “We never wanted this to happen today”, he said.` })).toEqual(['Facts']);
  });
  it('finds bait in both languages', () => {
    expect(bad({ text: `${text} Share this with your friends!` })).toContain('No engagement bait');
    expect(guard({ ...base, text: 'আমিন না লিখে যাবেন না' }).find((c) => c.name === 'No engagement bait')!.ok).toBe(false);
  });
  it('needs two sources for serious news and a calm tone', () => {
    expect(bad({ flags: ['death'], voices: 1, emotion: 'joy' })).toEqual(['Sources', 'Mood fits']);
    expect(bad({ flags: ['death'], voices: 2, emotion: 'empathy' })).toEqual([]);
  });
  it('finds private data, copies, wrong language, AI words, blocked words', () => {
    expect(bad({ text: `${text} Call 01712345678.` })).toContain('Privacy');
    expect(bad({ earlier: [text] })).toEqual(['Original']);
    expect(bad({ style: DEFAULT_STYLE })).toContain('Format');
    expect(bad({ text: `Here is the post:\n${text}` })).toContain('Format');
    expect(bad({ style: { ...base.style, blocked: ['rice'] } })).toEqual(['Allowed content']);
    expect(bad({ text: `${text} https://spam.example/x` })).toEqual(['Privacy']);
  });
  it('sees sensitive words without AI', () => { expect(flagsOf('সড়ক দুর্ঘটনায় ৫ জন নিহত')).toContain('death'); expect(flagsOf('নির্বাচন নিয়ে বিএনপির বৈঠক')).toContain('politics'); expect(flagsOf('Bangladesh win the cricket final')).toEqual([]); });
  it('works out sums without running code', () => { expect(evaluate('(৩০−২৫)×২×২৬')).toBe(260); expect(evaluate('alert(1)')).toBeNull(); expect(evaluate('1/0')).toBeNull(); });
});

describe('short Bangla words', () => {
  it('finds them alone and with endings, not inside other words', () => {
    for (const t of ['আজ রায় ঘোষণা', 'মামলার রায়ের পর', 'রায়ে বলা হয়']) expect(flagsOf(t), t).toContain('courts');
    expect(flagsOf('\u0986\u099c \u09b0\u09be\u09df')).toContain('courts');
    expect(flagsOf('নবীন বরণ অনুষ্ঠান')).toEqual([]);
    expect(flagsOf('পলাশ ফুল ফুটেছে')).toEqual([]);
    expect(flagsOf('নবীর জীবন')).toEqual(['religion']);
  });
});

describe('names are not religion', () => {
  it('knows family names, banks and newspapers', () => {
    for (const t of ['ভাড়া বাড়ছে, জানান সমিতির সভাপতি রফিকুল ইসলাম', 'নজরুল ইসলামের বাড়িতে চুরি', 'Transport secretary Nazrul Islam said fares rise', 'ইসলামী ব্যাংকের মুনাফা বেড়েছে', 'Hindustan Times reported on prices', 'হিন্দুস্তান টাইমসের খবর', 'Flights to Islamabad resume']) expect(flagsOf(t), t).not.toContain('religion');
    for (const t of ['ইসলাম ধর্ম নিয়ে আলোচনা', 'ধর্ম অবমাননার অভিযোগ', 'A debate about Islam in schools', 'Hindu temple damaged', 'মসজিদে হামলা']) expect(flagsOf(t), t).toContain('religion');
  });
});
