import { newsSearch, trendsUrl } from './sources';
import type { Source } from './types';

export interface Pack { id: string; name: string; help: string; country: string; language: string; sources: Pick<Source, 'kind' | 'url' | 'place' | 'name'>[] }
const gnews = (words: string, name: string, lang: string, country: string) => ({ kind: 'news' as const, url: newsSearch(words, lang, country), place: null, name });
const feed = (name: string, url: string) => ({ kind: 'rss' as const, url, place: null, name });
/** Ready sets of sources. They need no sign-in. The news sites give summaries, so posts have more facts than headlines alone. */
export const PACKS: Pack[] = [
  { id: 'bd', name: 'Bangladesh news', help: 'Prothom Alo, BBC Bangla, Bangla Tribune, Jago News, Google News and top searches', country: 'BD', language: 'bn', sources: [
    feed('Prothom Alo', 'https://www.prothomalo.com/feed/'), feed('BBC News Bangla', 'https://feeds.bbci.co.uk/bengali/rss.xml'), feed('Bangla Tribune', 'https://www.banglatribune.com/feed/'), feed('Jago News', 'https://www.jagonews24.com/rss/rss.xml'),
    gnews('', 'Google News Bangla', 'bn', 'BD'), gnews('অর্থনীতি when:1d', 'News: economy', 'bn', 'BD'), gnews('খেলা when:1d', 'News: sport', 'bn', 'BD'),
    gnews('বিনোদন when:1d', 'News: entertainment', 'bn', 'BD'), { kind: 'trends', url: trendsUrl('BD'), place: null, name: 'Google Trends BD' },
  ] },
  { id: 'world', name: 'World news in English', help: 'BBC, NPR, Google News and top searches', country: 'US', language: 'en', sources: [
    feed('BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml'), feed('NPR News', 'https://feeds.npr.org/1001/rss.xml'),
    gnews('', 'Google News', 'en', 'US'), gnews('business when:1d', 'News: business', 'en', 'US'), gnews('sports when:1d', 'News: sport', 'en', 'US'),
    gnews('technology when:1d', 'News: technology', 'en', 'US'), { kind: 'trends', url: trendsUrl('US'), place: null, name: 'Google Trends US' },
  ] },
];
