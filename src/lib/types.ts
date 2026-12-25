export type SourceKind = 'facebook' | 'rss' | 'news' | 'website' | 'trends';
export type Trust = 'official' | 'major' | 'normal' | 'rumour';
export type Counts = Partial<Record<'likes' | 'comments' | 'shares' | 'views', number>>;

/** One post or article as a reader returns it. */
export interface Collected {
  externalId: string;
  url: string;
  title: string;
  text: string;
  author: string;
  publishedAt: number | null;
  images: string[];
  engagement: Counts;
}

export interface Source {
  id: string;
  kind: SourceKind;
  /** Facebook only. */
  place: 'page' | 'group' | 'profile' | null;
  url: string;
  name: string;
  trust: Trust;
  important: boolean;
  /** "trends": never used as a fact (private groups and profiles). */
  use: 'facts' | 'trends';
  enabled: boolean;
  /** 0 = the shared pace (Facebook) or the default for its kind. */
  everyMin: number;
  nextAt: number;
  lastReadAt: number;
  lastFound: number;
  failures: number;
  health: 'new' | 'ok' | 'problem';
  message: string;
  /** Usual engagement per hour of age, learnt from earlier posts. */
  normal: number;
  normalSamples: number;
  createdAt: number;
}

export interface Item extends Collected {
  id: string;
  sourceId: string;
  firstSeenAt: number;
  lastSeenAt: number;
  topicId: string | null;
  tokens: string[];
}

export interface Snapshot {
  id?: number;
  itemId: string;
  at: number;
  total: number;
  likes: number;
  comments: number;
  shares: number;
}

export type Stage = 'emerging' | 'rising' | 'peak' | 'fading';
export interface Signals {
  speed: number | null;
  spread: number;
  discussion: number | null;
  fresh: number;
  search: number | null;
  acceleration: number | null;
}
export interface Topic {
  id: string;
  label: string;
  /** Set once the AI has named it. */
  labelled: boolean;
  category: string;
  /** Sensitive areas: politics, religion, crime, courts, ethnic, death, suicide, child, health. */
  flags: string[];
  score: number;
  peakScore: number;
  stage: Stage;
  signals: Signals;
  itemIds: string[];
  sourceIds: string[];
  /** Independent reports: copied text counts once. */
  voices: number;
  tokens: Record<string, number>;
  firstSeen: number;
  lastSeen: number;
  ignored: boolean;
}

export interface Fact {
  text: string;
  source: string;
  trusted: boolean;
  url: string;
}

export const ANGLES = ['question', 'critic', 'story', 'celebration', 'explainer', 'comparison', 'practical', 'summary'] as const;
export const EMOTIONS = ['pride', 'joy', 'hope', 'surprise', 'curiosity', 'nostalgia', 'concern', 'sadness', 'empathy', 'frustration', 'humour'] as const;
export type Angle = (typeof ANGLES)[number];
export type Emotion = (typeof EMOTIONS)[number];
export const SENSITIVE = ['politics', 'religion', 'crime', 'courts', 'ethnic'] as const;
export type Sensitive = (typeof SENSITIVE)[number];
export type SensitiveRule = 'post' | 'neutral' | 'ask' | 'skip';

export interface Style {
  language: string;
  voice: string;
  /** Empty = any topic. */
  topics: string[];
  blocked: string[];
  emotions: Emotion[];
  angles: Angle[];
  minWords: number;
  maxWords: number;
  emoji: number;
  hashtags: number;
  sensitive: Record<Sensitive, SensitiveRule>;
}

export type ChannelType = 'page' | 'page_api' | 'group' | 'profile' | 'webhook';
export interface Channel {
  id: string;
  type: ChannelType;
  name: string;
  url: string;
  /** Page ID, group ID or profile ID; checked before every post. */
  targetId: string;
  enabled: boolean;
  postsPerDay: number;
  when: 'ai' | 'even' | 'fixed' | 'random';
  times: string[];
  from: string;
  to: string;
  days: number[];
  gapMin: number;
  gapMax: number;
  busyFrom: string;
  busyTo: string;
  minScore: number;
  postsPerTopic: number;
  cooldownHours: number;
  breaking: boolean;
  slowStartDays: number;
  /** Use a lower score when there are not enough strong topics. */
  fill: boolean;
  /** null = the shared style. */
  style: Style | null;
  /** Page API token or webhook secret. Never exported or shown in full. */
  secret: string;
  nextSlotAt: number;
  createdAt: number;
  health: 'new' | 'ok' | 'problem';
  message: string;
  failures: number;
}

export type PostState =
  | 'waiting_review' | 'scheduled' | 'submitting' | 'uncertain' | 'published' | 'pending_approval'
  | 'practice' | 'dropped' | 'expired' | 'rejected' | 'needs_attention';

export interface Check { name: string; ok: boolean; note: string }
export interface Post {
  id: string;
  channelId: string;
  topicId: string;
  topicLabel: string;
  category: string;
  state: PostState;
  text: string;
  angle: Angle;
  emotion: Emotion;
  reason: string;
  score: number;
  signals: Signals | null;
  facts: Fact[];
  checks: Check[];
  provider: string;
  dueAt: number;
  createdAt: number;
  writtenAt: number;
  submittedAt: number;
  publishedAt: number;
  link: string;
  externalId: string;
  message: string;
  verifyCount: number;
  verifyAt: number;
  manual: boolean;
  /** The user said yes to this post. */
  approved?: boolean;
  /** The user did not want it: its story is not used again. */
  skipped?: boolean;
  /** The user is editing it; it does not go out before this time. */
  holdUntil?: number;
  breaking: boolean;
  resultStep: number;
  resultAt: number;
  results: { at: number; hours: number; likes: number; comments: number; shares: number }[];
  /** Engagement compared with the channel's usual result. */
  ratio: number | null;
}

export interface Learning { key: string; channelId: string; feature: string; value: number; samples: number }
export interface AiCall { id?: number; at: number; provider: string; task: string; tokens: number; estimated: boolean; ms: number; error: string }
export interface Activity { id?: number; at: number; level: 'info' | 'good' | 'warn' | 'bad'; text: string }
