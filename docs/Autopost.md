# Autopost: complete project plan

Version 1.2 of the plan, 2026-12-25. Status: version 1 and Goals are built; see the README for use and tests.

**Autopost is a Chrome extension that watches the sources you choose, finds the topic people care about most right now, writes a post about it, and publishes it to your Facebook Page, Group or profile without you.**

You set the sources, the target channels and the rules once. After that the AI decides what to post, when, from which angle and with which emotion.

Contents:
[1 Goal](#1-goal-and-scope) ·
[2 How it works](#2-how-it-works) ·
[3 Hard limits](#3-hard-limits-to-know-before-building) ·
[4 Reuse](#4-what-we-reuse-from-replyzoo-and-scrapzoo) ·
[5 Architecture](#5-architecture) ·
[6 Scraper](#6-scraper) ·
[7 Trend engine](#7-trend-engine) ·
[8 AI brain](#8-ai-brain) (with [Goals](#goals)) ·
[9 AI access](#9-ai-access) ·
[10 Token budget](#10-token-budget) ·
[11 Guard](#11-the-guard-checks-before-every-post) ·
[12 Publisher](#12-publisher) ·
[13 Running unattended](#13-running-unattended) ·
[14 Learning](#14-learning-from-results) ·
[15 Screens and UI](#15-screens-and-ui-design) ·
[16 Settings](#16-settings-and-defaults) ·
[17 Data](#17-data-model) ·
[18 Account safety](#18-account-safety) ·
[19 Security](#19-security-and-privacy) ·
[20 Edge cases](#20-edge-cases) ·
[21 Phases](#21-build-phases) ·
[22 Testing](#22-testing) ·
[23 Decisions](#23-decisions-for-the-owner) ·
[24 References](#24-references)

---

## 1. Goal and scope

### Goal

Get the most real engagement (comments, shares, reactions) on your own Facebook channels by posting about the right topic, at the right time, from the angle that makes people want to respond.

### What the human does

1. Adds sources, such as 10 newspaper Pages and 10 news websites.
2. Adds target channels, such as one Page, two Groups and a profile.
3. Chooses the rules: language, topics, moods, posts per day, active hours.
4. Turns it on.

Everything after that is automatic. Reviewing posts by hand is available but optional.

### In version 1

| Area | Included |
| --- | --- |
| Sources | Facebook Pages, Groups and profiles; RSS feeds; news websites; Google News searches; Google Trends by country |
| Brain | Trend detection, topic choice, angle, emotion, format, writing, timing, learning from results |
| Output | Facebook Page, Facebook Group, personal profile, webhook |
| AI access | Your own signed-in AI account in a browser tab (default), Revoye, or an API key |
| Screens | Full dashboard page and a small popup |

### Later

Instagram, X, YouTube and LinkedIn as sources; more output channels; AI-made images and short video; an account server with subscriptions; a cloud version that runs while the computer is off.

### Not planned

- Fake likes, comments or shares, or several accounts that act together.
- Hiding automation from Facebook, solving captchas, or passing a security check.
- Invented news. Emotion comes from the true story, never from a made-up detail.

---

## 2. How it works

```mermaid
flowchart LR
  S[Sources] --> C[Scraper]
  C --> D[(Local database)]
  D --> T[Trend engine<br/>no AI, free]
  T --> B[AI brain<br/>decide, then write]
  B --> G[Guard<br/>facts, safety, duplicates]
  G --> P[Publisher]
  P --> F[Page / Group / Profile / Webhook]
  F --> L[Results reader]
  L --> D
```

**An example day**

1. From 07:00 the scraper checks news feeds every few minutes and Facebook sources at a slower pace.
2. At 11:40 six sources are reporting one story, and its comments are growing five times faster than normal for those Pages. The trend engine scores it 88 out of 100.
3. A posting slot is due at 12:00. The AI sees the eight best topics in short form and picks this one. It chooses the angle "question", the emotion "concern" and the format "short text".
4. The AI writes the post from a fact list. The guard confirms that every number and name appears in the sources.
5. The publisher posts to the Page, then writes a different version for the Group later.
6. After 1, 6, 24 and 72 hours Autopost reads the results and learns what worked.

**The main design rule:** code does everything that can be counted, and AI does only what needs judgement. This keeps the cost low and the behaviour predictable.

---

## 3. Hard limits to know before building

These come from Facebook, Chrome and the AI providers. No design removes them, so the plan works around them.

| Limit | What it means for Autopost |
| --- | --- |
| **Automating Facebook in the browser is against Meta's terms.** Meta bans automated data collection without permission [1][2]. | The account that runs Autopost can be restricted or disabled. Slow pacing lowers the risk but cannot remove it. Section 18 limits the damage. |
| **Meta has an official posting API for Pages only.** The Groups API was removed in 2024 [3], and there is no official API to post to a personal profile. | Pages get an official, safer route (section 12). Groups and profiles can only be posted to through the browser. |
| **Facebook cuts the reach of "engagement bait"**, meaning posts that directly ask for likes, shares, comments or tags [4], and of accounts that mostly reuse other people's content [5]. | "Comment YES if you agree" hurts the goal. Autopost earns comments with a real question or opinion, and always writes original text. |
| **The browser must be running.** An extension cannot wake a sleeping computer. A missed alarm fires once, on wake [6]. | Autopost cannot post while the computer is off or asleep. Section 13 covers automatic start, staying awake and catching up. |
| **Facebook does not show impressions on other people's normal posts.** | Trends are measured from reactions, comments, shares and their speed. Views are used only where Facebook shows them, such as on video. |
| **ChatGPT's and Claude's consumer terms restrict automated use** of a signed-in account [7][8]. | The browser-tab mode costs nothing extra but can lead to limits on that AI account. API access is the permitted route and is always offered. |

### Can Facebook be scraped every minute?

Yes, as a **rotation**: every minute Autopost opens the *next* source, one by one. With 10 sources, each one is read about every 10 to 15 minutes.

Opening *all* 10 sources every minute is not possible, because reading one page properly takes about 30 to 90 seconds and Autopost opens one page at a time.

The user chooses the speed. Faster rotation means more page visits from one account, and so more risk. ScrapZoo, our own reference, allows only 24 Facebook runs a day. The screen always shows the expected number of visits before the user saves. News feeds and websites need no login, so they can be checked every minute with no Facebook risk.

---

## 4. What we reuse from ReplyZoo and ScrapZoo

Both repositories were read in full where they matter here. They use the same stack, so code can be moved over directly: WXT, React 19, TypeScript, Tailwind 4 and Dexie on Manifest V3.

### From ReplyZoo: AI access and safe operation

| Part | File in `apps/extension/src` | Use in Autopost |
| --- | --- | --- |
| One `generate()` call for every provider | `ai/router.ts` | Keep |
| Provider list, settings, default choice | `ai/providers/catalog.ts`, `ai/provider-config.ts`, `ai/active-provider.ts` | Keep; put browser accounts first |
| Drivers for ChatGPT, Gemini, Claude, DeepSeek, Qwen, Perplexity | `ai/web/revoye/*` | Copy unchanged and keep `SOURCE.md`, so fixes made in Revoye can be copied again |
| Error types (`NOT_LOGGED_IN`, `RATE_LIMITED`, `UI_CHANGED`…) | `ai/errors.ts` | Keep; they drive the fallback rules |
| Reading JSON from an AI answer | `ai/output.ts` | Keep the parser; new schemas |
| Separate work window with one tab per job | `core/workspace.ts` | Keep; Autopost never touches the user's own tabs |
| One Facebook action at a time | `core/actor.ts` | Keep; scraping and posting share it |
| Automatic stop on a security screen | `core/breaker.ts` | Keep |
| "Submitting" and "uncertain" states | `core/ledger.ts`, `core/scheduler.ts` | Keep the idea; this prevents double posts |
| Text entry in Facebook's editor | `core/workspace.ts`, `facebook/dom/kit.ts` | Keep; the post box still needs new code |

### From ScrapZoo: collection and delivery

| Part | File in `src/lib` | Use in Autopost |
| --- | --- | --- |
| Facebook reader: text, exact date, images, reactions, comments, shares | `sources/page.ts` `readFacebook` | Keep |
| RSS, Atom and website readers | `sources/feeds.ts`, `sources/page.ts` | Keep |
| Login and security-check detection | `sources/page.ts` `readWall` | Keep |
| Schedules: interval, fixed times, random time in a window | `schedule.ts` | Keep |
| Signed webhooks with retries | `deliver.ts` | Keep for the webhook channel |

### What must change or be built

These gaps were found in the code. Copying it without these changes would give a trend engine that does not work.

1. **ScrapZoo saves each post once and then ignores it.** It also stops scrolling when it reaches posts it already knows. Trend detection needs the *growth* of each post, so Autopost must read known posts again and save a new count each time.
2. **ScrapZoo's Google News address is fixed to US English.** Autopost needs language and country settings. For Bangla news in Bangladesh: `hl=bn&gl=BD&ceid=BD:bn`. This address and the Google Trends feed for `geo=BD` both answered when tested on 2026-12-24.
3. **The Facebook reader depends on Facebook's internal page data** (`CometRelayEnvironment`). Facebook can change it at any time, so Autopost adds a second reader that uses the visible page.
4. **Neither project can create a post.** ReplyZoo writes replies and ScrapZoo only reads. The publisher is new and is the riskiest part, so it is tested first (phase 0).
5. **ReplyZoo's page helper makes a hidden tab report that it is visible.** Autopost keeps this for AI tabs, where the copied drivers need it. It does not use it on Facebook. When Facebook must be visible, a small real window is shown, as ScrapZoo does.

---

## 5. Architecture

```
Chrome extension (Manifest V3)
├─ Service worker            the engine; can stop and restart at any time
│   ├─ Scheduler             one 30-second alarm finds work that is due
│   ├─ Facebook actor        one Facebook action at a time, shared by all jobs
│   ├─ Scraper → Trends → Brain → Guard → Publisher → Results
│   └─ Safety                limits, breaker, pause
├─ Work window               one tab for Facebook, one for the AI account
├─ Page scripts              small readers and writers injected only there
├─ Dashboard                 full-page app
├─ Popup                     status and quick controls
└─ IndexedDB (Dexie)         all data, on this computer
```

Rules that keep it reliable:

- **Nothing important lives only in memory.** Chrome normally stops an idle worker after 30 seconds [9]. Every step saves its state first, so a restart continues from the same place.
- **Small steps.** Each job is short and safe to repeat, except the final publish click, which has its own protection (section 12).
- **Adapters.** Sources, AI providers and output channels each follow one interface. Adding Instagram or X later does not change the brain.

```ts
interface SourceAdapter  { id: string; collect(source: Source): Promise<CollectedPost[]> }
interface AiProvider     { id: string; generate(req: AiRequest): Promise<AiResult> }
interface ChannelAdapter {
  id: string;
  check(channel: Channel): Promise<ChannelHealth>;       // signed in? allowed to post?
  publish(post: Draft, channel: Channel): Promise<PublishResult>;
  verify(post: PostRecord): Promise<'live' | 'pending_approval' | 'missing' | 'unknown'>;
  results(post: PostRecord): Promise<Engagement | null>;
}
```

### Permissions

| Permission | Why | When asked |
| --- | --- | --- |
| `storage`, `unlimitedStorage`, `alarms`, `scripting`, `notifications` | Core work | Install |
| `idle` | Show a window only when the user is away | Install |
| `facebook.com`, `business.facebook.com` | Read and post | Install |
| Google News, Google Trends, each news site, webhook, AI site or AI API | Only what the user adds | When added |
| `background` | Start with the computer and keep running with no window open | When turned on |
| `power` | Keep the computer awake | When turned on |

Autopost never asks for cookies, passwords or browsing history.

---

## 6. Scraper

### Sources

| Type | Reads | Default check | Fastest |
| --- | --- | --- | --- |
| RSS or Google News | Headline, summary, time | 5 min | 1 min |
| News website | Headlines from the page, when there is no feed | 15 min | 1 min |
| Google Trends | Popular searches for the country | 30 min | 5 min |
| Facebook Page, Group, profile | Text, time, reactions, comments, shares | Rotation: next source every 4 to 8 min | Next source every 1 min |

When the user pastes a link, Autopost detects the type, opens it once, and shows the last five posts as a test before saving.

Every source also has: name, category, language, country, **trust level** (official, major news, normal, rumour), **weight** and **use** (facts and trends, or trends only). Personal profiles and private groups are always "trends only" (section 11).

### Timing: how often, in what order, and with what delay

Everything here can be changed by the user. Most people only choose a pace.

**1. Pace (the simple choice)**

| Pace | Opens the next source every | Visits a day, about | With 10 sources, each is read about every | Daily visit limit |
| --- | --- | --- | --- | --- |
| Careful | 8 to 15 min | 85 | 2 hours | 100 |
| **Balanced** (default) | 4 to 8 min | 165 | 1 hour | 200 |
| Fast | 2 to 4 min | 330 | 30 min | 400 |
| Custom | Any range from 1 min | Shown live | Shown live | Any number, or none |

Times are counted from the start of one visit to the start of the next. The numbers assume 16.5 hours of reading a day, before breaks. The time is picked at random inside the range for every visit, so visits never follow a fixed clock.

**2. Rotation (many sources, one by one)**

- Only one Facebook page is open at a time. The next visit never starts until the last one has finished.
- After each visit there is always a rest of at least 20 seconds, even at the fastest setting.
- The source that has waited longest goes first, with a small random change in order. No source is forgotten.
- Sources marked important, and sources that start trends often, get more turns.
- When feeds show a breaking story, the best matching sources move to the front.
- Reading the results of our own posts uses the same rotation.

**3. Own timing for one source (optional)**

Any source can leave the shared pace and use every N minutes, fixed times, or a random time inside a window. If the settings need more time than exists, the screen says so and shows the real result, for example: "You asked for every 2 minutes. With 10 sources it will be about every 13 minutes."

**4. Start, finish and breaks**

| Setting | Default | What it does |
| --- | --- | --- |
| Reading hours | 07:00 to 23:30 | Per weekday; can be all day |
| Random start | Up to 30 min later | The day does not begin at the same minute |
| Random finish | Up to 30 min earlier | The day does not end at the same minute |
| Short break | 5 to 15 min after every 8 to 15 visits | Rests between groups of visits |
| Long break | Off | One or two longer pauses, such as lunch |

**5. Behaviour on the page**

| Step | Default |
| --- | --- |
| Wait after the page opens | 3 to 8 seconds, and until posts are visible |
| Scroll | Smooth, uneven steps of about one screen |
| Pause between scrolls | 2 to 7 seconds, longer when there is more text |
| Screens read in one visit | 2 to 6; stops early when nothing is new |
| Length of one visit | About 30 to 90 seconds; never over 4 minutes |
| Typing a post | Normal typing speed for short text; long text is entered in parts |

This pace also makes scraping more reliable, because Facebook loads posts only while a page is being read at a normal speed. It lowers the load on the account but **does not make automation allowed or invisible**. All stop rules in section 18 stay on at every pace, and Autopost never fakes the browser's identity or passes a security check.

**6. Balancing with posting**

Reading and posting share one Facebook account, so they share one queue:

1. A post that is due goes first.
2. Then breaking stories.
3. Then normal reading, then results.

The dashboard shows a **capacity bar**: how much of the available Facebook time the current settings use. Example for Balanced reading and 100 browser posts a day: 165 visits × 75 seconds plus 100 posts × 90 seconds is about 6 hours of a 16.5-hour day, or 36%. Above 80%, Autopost warns the user and reads less often so that posts stay on time.

### What one Facebook visit does

1. Opens the source in the work tab and checks for a login or security screen.
2. Reads the first screen of posts, then scrolls only if new posts are still appearing.
3. For each **new** post, saves text, author, time, link, image addresses and counts.
4. For each **known** post under 48 hours old, saves only a new count.
5. Skips adverts, suggested posts and old pinned posts.

Comment text is not collected in bulk. For a finalist topic only, Autopost may open one post and read up to 20 top comments to understand the public mood. Names are dropped before saving.

### Cleaning

- Normalise Unicode and spaces, remove tracking codes from links, and detect the language (Bangla, English, or Bangla written in English letters).
- Read counts in every form Facebook uses: `1.2K`, `১.২ হাজার`, `12,345`.
- Mark near-identical text as **one report**. Ten Pages copying one agency story count as one voice, not ten.

---

## 7. Trend engine

This part runs on the computer with no AI and no cost. It turns hundreds of posts into a short ranked list.

### Step 1: group posts into topics

Posts are compared by shared names, places, numbers, rare words and letter patterns, within a 48-hour window. This works for Bangla and English without a language model. A small AI call then joins groups that local matching cannot, such as a Bangla and an English report of one event, and gives each topic a short label.

### Step 2: score each topic from 0 to 100

| Signal | Weight | Meaning |
| --- | --- | --- |
| Speed | 30% | Engagement gained per hour compared with what is **normal for that source** at the same post age |
| Spread | 25% | How many independent sources report it |
| Discussion | 15% | Share of comments and shares against simple likes |
| Freshness | 15% | Time since the first report; halves every 6 hours |
| Search interest | 10% | The topic is in Google Trends |
| Acceleration | 5% | Growing faster than in the previous period |

The comparison with "normal for that source" matters. 500 comments may be ordinary for a national newspaper and huge for a local Page.

The score is then multiplied by:

- **Fit** (0 to 1): how well it matches the channel's chosen topics, place and audience.
- **Newness** (0 to 1): lower if we already posted about it, unless something important changed.
- **Risk** (0 or 1): zero for a blocked topic.

When a signal is missing, for example a news feed with no reaction counts, its weight is shared among the others.

### Step 3: give each topic a stage

`emerging` → `rising` → `peak` → `fading`. The best time to post is **rising**. Fading topics are dropped unless the post is a daily summary.

### Modes

| Mode | Looks at | Used for |
| --- | --- | --- |
| Breaking | Last 60 minutes, with at least 3 independent sources and a score of 85 or more | Posting quickly, outside the normal slots but inside the user's limits |
| Rolling (default) | Last 6 hours | Normal slots |
| Day review | The whole day | One evening post on the most discussed topic |

**First days:** with no history there is no "normal". Autopost uses general starting values, shows "learning" on the screen, and turns breaking mode on after three days of data.

---

## 8. AI brain

The AI makes two decisions in two short calls. Both must return JSON that matches a fixed schema.

### Call 1: decide

**It receives:** the top 8 topics as short cards (label, stage, score, source count, key facts, public mood), the channel's profile, the recent posts by title, and what has worked before.

**It returns:**

```json
{
  "action": "post",
  "topic_id": "t_81",
  "angle": "question",
  "emotion": "concern",
  "format": "short_text",
  "timing": "now",
  "expected": 0.74,
  "backup_topic_id": "t_77",
  "reason": "Rising fast, affects daily life, two clear sides"
}
```

`action` may also be `wait` or `skip`. **Not posting is a valid decision**, because a weak post lowers the reach of later ones.

### The choices it has

| Angle | Good for |
| --- | --- |
| Question | Topics where people have real experience or disagree |
| Critic | Public decisions, prices, services; criticises actions, not groups of people |
| Emotional story | Human events, loss, courage, kindness |
| Celebration | National success, achievement, sport |
| Explainer | Confusing news: what happened and what it means for you |
| Comparison | Then and now, here and elsewhere |
| Practical | What to do, who can help, how to stay safe |
| Day summary | Evening review |

**Emotions:** pride, joy, hope, surprise, curiosity, nostalgia, concern, sadness, empathy, frustration, humour. The user allows or blocks each one per channel.

**Matching rules, checked in code:**

- Death, injury, disaster, abuse: only sadness, empathy, concern or practical. Never humour or celebration, and no selling.
- An accused person who is not convicted: "accused" or "alleged", always.
- Suicide and crimes against children: skipped by default.

### Call 2: write

**It receives:** the decision, a **fact pack** (each fact with its source), the channel's voice, language and length, and three recent posts to avoid repeating.

**It returns:** two versions, the facts used in each, and which one it prefers.

**Writing rules in the prompt:**

- The first line must make a person stop scrolling, because Facebook hides the rest behind "See more".
- One idea per post. Short sentences. Everyday words in the channel's language.
- Use only the facts in the pack. No new numbers, names, quotes or causes.
- Add something of our own: a view, a comparison, a consequence, a real question.
- End with a question a person can answer from their own life, not "like and share".
- On a personal profile, never invent a personal experience.

### Example of the difference

| Weak: Facebook lowers its reach | Strong: people want to answer |
| --- | --- |
| "Bus fares are up again! Comment YES if you are angry 😡 Share now!" | "Bus fare is up from 25 to 30 taka. For someone who travels twice a day, that is about 260 taka more every month. What did you have to cut to cover it?" |

*(The second is an illustration. In use, 25 and 30 must come from the sources. The monthly figure is simple arithmetic: 5 taka × 2 trips × 26 days.)*

### Images

| Option | Status |
| --- | --- |
| Text only | Default |
| Text card made by Autopost in brand colours | Phase 4 |
| Link to the source article | Phase 4, optional |
| The user's own image library | Phase 4, optional |
| AI-made picture | Later; labelled as AI when realistic, because Meta requires labels on some realistic AI media [10] |

Photos from sources are **not** reused. They belong to the newspaper or photographer.

### Goals

A channel posts about the strongest topics in one style. A **goal** adds a second kind of post with its own purpose, for example political humour to a profile, or a prediction to a Page. With no goal, everything works as described above.

| A goal decides | Choices |
| --- | --- |
| Which stories | All sources, or only the chosen ones |
| How it picks | The strongest topics, or every good new story (newest first, at most 24 hours old) |
| What about | Any topic, chosen subjects, or the user's own words. This is strict: other stories are left out |
| Kind of post | Normal, funny (a joke or meme in words), or prediction |
| Style | Its own voice, language, length and emotions, and an instruction in the user's own words |
| Where and when | One channel, its own number a day, times, days and hours, or "when a new story appears" |
| Approval | "Ask me before each post", also in Autopilot |

**What stays shared**

- **Reading.** Goals never open a site. There is one reader and one pool of stories. A source used by three goals is read once, at the shortest time that any of them asks for. A goal never makes a source slower. A Facebook source on the shared pace keeps taking turns with the others, but does not wait longer than the goal asks.
- **Facts.** A goal with its own sources takes its stories only from them, but the other sources still confirm facts and show how big a story is.
- **The channel.** One story is used once on a channel, whichever goal wrote it. Posts of different goals keep about 10 minutes between them, and the channel can have one limit for everything together.
- **Tokens.** Still one decision and one writing step for each post, plus a second look for funny posts and predictions. Goals with chosen subjects, jokes and predictions may also need up to three short calls that name new stories; each story is named once. A story that a goal has left out is not offered to the AI for that goal again.

**What is separate:** the timing and what is learned. What works for jokes says little about news.

A source can be marked **only for goals**. It is read as usual, but it does not count as a trend and normal posts never use it. The normal posts of a channel can also be turned off, so that only goals post there.

**Extra rules, checked in code**

| Kind | Never about | Also |
| --- | --- | --- |
| Funny | Death, disaster, crime, courts, illness, children, religion, ethnic groups | Politics only when the user turns it on; no invented words from a real person; no jokes at all while a tragedy is the big news of the day |
| Prediction | The same areas | Must say that it is a guess; must not sound certain; a new number is allowed only inside a sentence that is a guess; no guess about an election, court or crime result |

A joke or prediction is made only about a story that the AI has already named and checked for these areas. If the AI refuses a story for a goal, only that goal leaves it out.

If a goal is changed, posts written for its old settings are removed. If its channel or sources are gone, it stops and says why. It never turns to all sources by itself.

Picture memes are not made yet; they belong to "Images" above.

---

## 9. AI access

The user chooses a main provider and a backup order.

| Way | Cost | Reliability | Notes |
| --- | --- | --- | --- |
| **Own AI account in a browser tab** (default): ChatGPT, Gemini, Claude, DeepSeek, Qwen | Nothing extra | Medium | Uses the plan the user already has. Stops working when signed out, out of quota, or when the site changes. See the terms warning in section 3. |
| **Revoye** | By plan | High | One key, as in ReplyZoo |
| **API key**: Anthropic, Google Gemini, any OpenAI-compatible service, or a local model | Pay per use, or free if local | Highest | Permitted route for automation; recommended for long unattended use |

**How the browser tab works**, from ReplyZoo: open the AI site in the work window, start a new chat (temporary chat on ChatGPT), enter the prompt, confirm that it was sent, wait until the answer is finished and stable, read it, and close the tab after two idle minutes.

**When something fails**

| Problem | Action |
| --- | --- |
| Timeout or not sent | Retry once, then use the backup |
| Not signed in | Use the backup and notify the user |
| Limit reached | Rest that provider until its reset time, or for 15 minutes; use the backup |
| Site changed | Turn that provider off, use the backup, notify |
| Answer is not valid JSON | Ask once for a correction, then use the backup |
| AI refuses the topic | Do not try another AI to get around it; use the backup topic |
| No provider works | Keep collecting, skip the slot, notify once |

**Settings per task:** a cheap, fast model can label topics while a stronger one decides and writes. With browser accounts, all tasks use whatever model that account offers.

---

## 10. Token budget

These are planning estimates for one channel with four posts a day. Bangla usually uses more tokens than English for the same text, so phase 3 must measure the real numbers.

| Call | Per day | Tokens each | Total |
| --- | --- | --- | --- |
| Label and join topics, in batches | 6 | 1,800 | 10,800 |
| Decide | 4 | 2,200 | 8,800 |
| Write | 4 | 2,200 | 8,800 |
| Extra check for sensitive topics | 1 | 1,000 | 1,000 |
| **Total** | **15** | | **about 29,400** |

How it stays low:

1. Scoring, filtering, grouping and duplicate checks are normal code.
2. The AI sees topic cards of about 150 tokens, never raw posts.
3. No call is made unless a slot is due or a story is breaking.
4. If the topics have not changed since the last decision, that decision is reused.
5. Topic labels are saved and never asked for twice.
6. One research step serves all channels. Each extra channel adds only a decide and a write call.
7. Scraped text is shortened before use, and answers have a length limit.
8. At high volume, one decide call plans the next five posts together.
9. A **daily limit** on calls or tokens is optional and **off by default**. If the user sets one, labelling stops at 80% and AI work stops at 100% until the next day.

### Cost at 100 posts a day

| Call | Per day | Tokens each | Total |
| --- | --- | --- | --- |
| Label and join topics | 12 | 1,800 | 21,600 |
| Decide, five posts at a time | 20 | 3,000 | 60,000 |
| Write | 100 | 2,200 | 220,000 |
| Extra check for sensitive topics | 25 | 1,000 | 25,000 |
| **Total** | **157** | | **about 326,600** |

A signed-in AI account may reach its own usage limit at this volume. Autopost then moves to the next AI in the backup order. For 100 posts a day, an API key or Revoye should be in that list.

The dashboard shows tokens per day and per post. Browser tabs do not report usage, so those numbers are estimated and marked as estimates.

---

## 11. The guard: checks before every post

A post must pass all checks. The checks are code, so the AI cannot talk its way past them.

| Check | Rule | If it fails |
| --- | --- | --- |
| **Facts** | Every number, date, name and quote must be in the fact pack; arithmetic is recalculated | Rewrite once, then drop |
| **Sources** | A normal claim needs 1 trusted source. Deaths, crimes, accusations, health and disasters need 2 independent ones | Wait for a second source |
| **Freshness** | Facts are checked again just before posting; death tolls and scores change | Update or drop |
| **Duplicates** | Not close to our posts from the last 30 days, or to any source text | Rewrite once, then drop |
| **Engagement bait** | No "like if", "share this", "tag a friend" or "comment YES" | Rewrite once |
| **Blocked topics and words** | The user's list plus the fixed rules below | Drop |
| **Emotion match** | Rules in section 8 | Rewrite once |
| **Privacy** | No phone numbers, addresses, or names of private people | Drop |
| **Format** | Right language, length, emoji and hashtag limits; no leftover AI phrases such as "Here is your post" | Fix or rewrite |

**Fixed rules the user cannot turn off:** no hate or calls to violence against any group, no sexual content about minors, no invented facts or quotes, no private personal data, no medical or voting misinformation, and no pretending to be another person or news brand.

**Sensitive topics the user controls:** politics, religion, crime, courts, ethnic tension. Each can be `post`, `neutral question only`, `ask me` or `skip`.

Defaults: religion and ethnic tension `skip`; politics and courts `neutral question only`; crime `post`, with two sources.

**Bangladesh:** the 2025 cyber law keeps an offence for inciting religious hatred that leads to violence, and tougher changes were being debated in late 2026 [11]. The person who owns the Page is responsible for what Autopost posts. Get local legal advice before posting on politics, religion or crime at scale.

**Private sources:** posts from private groups and personal profiles only show *that* people are talking about a topic. They are never quoted, named or used as a fact.

**After posting:** Autopost watches the topic for 24 hours. If sources remove or contradict the story, it notifies the user, stops using that topic and, if the user allowed it, deletes the post.

---

## 12. Publisher

### Channels

| Channel | Method | Notes |
| --- | --- | --- |
| **Page, browser** (default) | Meta Business Suite post form | Chosen over switching to the Page on facebook.com, because switching changes the identity in the user's own tabs too |
| **Page, official API** (recommended) | Graph API with a Page access token [12] | Needs a one-time Meta app setup. Lowest risk, and no window is needed. |
| **Group** | Post box on the Group page | Works only for a member who may post; may wait for admin approval |
| **Profile** | Post box on facebook.com | Audience (Public or Friends) is set and checked each time |
| **Webhook** | Signed HTTPS request | Sends the finished post and its data to another application |

The webhook can run beside Facebook or in place of it.

### Steps to publish

1. Check pause, limits, active hours, and that the channel is healthy.
2. Open the page and confirm **the right account and the right target**. If the name or ID does not match, stop.
3. If a draft is already in the box, leave it alone and try later.
4. Enter the text, add an image if there is one, and read the text back. It must match exactly, including Bangla letters and line breaks.
5. Save the state as `submitting`, then click Post **once**.
6. Wait for the form to close, find the new post, and save its link and ID.

### Never post twice

```mermaid
stateDiagram-v2
  [*] --> planned
  planned --> writing
  writing --> checked: guard passed
  writing --> dropped: guard failed
  checked --> waiting_review: review mode
  waiting_review --> scheduled: approved
  waiting_review --> expired: too late
  checked --> scheduled: autopilot
  scheduled --> submitting
  scheduled --> expired: topic too old
  submitting --> published: post found
  submitting --> pending_approval: group admin
  submitting --> uncertain: crash or no answer
  uncertain --> published: found on the page
  uncertain --> needs_attention: not clear after 3 checks
  pending_approval --> published
  pending_approval --> rejected
  published --> measured
```

If Chrome closes between the click and the confirmation, the post becomes `uncertain`. Autopost then looks for it on the target and **never clicks Post again for that draft**. A missing post is a smaller problem than a double post.

### Several channels

- Each channel gets its own text. The same text in many groups looks like spam.
- Channels on one topic are spaced by at least 20 minutes by default.
- If one channel fails, the others continue.

### Posting volume and timing

**The user sets the number, and Autopost has no built-in maximum.** 100 posts a day is supported. The number is a target: Autopost never publishes a post that failed the guard just to reach it.

| Setting | Choices |
| --- | --- |
| Posts per day | Any number, for each channel |
| When | AI chooses; spread evenly; fixed times; or random inside windows |
| Gap between posts | Automatic, or the user's own range such as 5 to 15 min |
| Posting hours | Per weekday, with random start and finish. Fixed times are the user's own choice, so only the weekday limits them |
| Busy hours | More posts in chosen hours, such as 19:00 to 22:00 |
| When there are not enough strong topics | Post fewer (default), accept a lower score, or use everyday topics |

The automatic gap is worked out from the number. For 100 posts between 08:00 and 23:00, the average is one every 9 minutes, chosen at random between about 5 and 13.

**What high volume needs**

- **Enough topics.** 100 posts a day needs many active sources. One topic may be used several times (1 to 5) if each post has a different angle and passes the duplicate check.
- **Fresh facts.** Up to three drafts are prepared ahead, and their facts are checked again before posting.
- **Honest advice.** At a high number the screen says once: "Many posts a day can lower the reach of each post, and Facebook may see them as spam." The user decides. There is no block.
- **Results as proof.** The Results page compares average engagement per post with posts per day, so the user can see which number really works best.

---

## 13. Running unattended

| Situation | What happens |
| --- | --- |
| Computer starts | With "Start with computer" on, Chrome runs in the background at login [13] and Autopost continues. Off by default; offered during setup. |
| Chrome opens | Autopost resumes by itself. The user can choose "stay paused" instead. |
| Chrome window closed | Continues if "Start with computer" is on; otherwise stops until Chrome opens |
| Computer asleep | Nothing runs. After waking, one catch-up round runs. |
| Slots were missed | They are **not** all posted at once. Old drafts expire, and the next slot uses fresh topics. |
| No internet | Waits and retries with longer gaps; the network failure does not count as a source failure |
| Screen locked | Feeds, API providers and the Page API should continue. Browser posting must be tested in phase 0. |
| User is working | Work stays in its own window, which does not take focus unless the user is away |
| Chrome or Autopost updates | State is saved, and work continues after the restart |

"Keep computer awake" is an optional setting. It cannot stop a laptop from sleeping when its lid is closed.

**For real 24-hour posting,** use a computer that stays on. A cloud version is a later project.

**When Autopost needs a person,** it sends one clear notification: sign in to Facebook, sign in to the AI, a security check appeared, or no post for 24 hours. An optional daily summary can go to the webhook.

---

## 14. Learning from results

Results are read at 1, 6, 24 and 72 hours. Several posts on one channel are read in a single visit. Above 20 posts a day, a sample is read at 1 and 6 hours and every post once at 24 hours.

**Engagement score** = reactions × 1 + comments × 4 + shares × 5, compared with the channel's usual result at the same age. The weights can be changed.

What it learns, per channel: which topics, angles, emotions, lengths, formats and hours work.

How it learns:

- 80% of posts use what works and 20% try something else, so it does not repeat one style forever.
- A pattern needs at least 8 posts before it has a real effect.
- Older results slowly count less, because audiences change.
- The AI receives a short text such as "Questions about prices: +60%. Celebration posts after 21:00: −30%."
- Learning can change style and timing. It can **never** loosen the guard, the limits or the sensitive-topic settings.
- If ten posts in a row are far below normal, Autopost tells the user and suggests a change. It lowers the number by itself only if the user allowed that.

---

## 15. Screens and UI design

**Goal: a person who has never used an automation tool can set up Autopost in five minutes and understand its status in five seconds.**

### Design rules

1. **One main thing per screen.** Each page answers one question and has one main button.
2. **Simple first, details on request.** The user sees a few clear choices. "Advanced" is closed by default and holds the rest.
3. **Good defaults.** A user can finish setup without opening Advanced.
4. **Plain words.** No technical terms on screen.
5. **Always show the effect.** Next to each timing or volume setting, one sentence says what will happen.
6. **Always show status.** Running, paused or needs attention is visible on every page.
7. **Every problem has a button.** An error says what happened and offers the fix.
8. **Easy to undo.** Changes save by themselves with "Saved · Undo". Only deleting data asks for confirmation.

### Navigation

Nine pages in two groups, in a left sidebar:

| Group | Page | Question it answers |
| --- | --- | --- |
| Daily use | **Home** | Is it working, and what did it do today? |
| | **Trends** | What are people talking about now? |
| | **Posts** | What was posted, and what is next? |
| | **Results** | What is working? |
| Setup | **Sources** | Where does it read? |
| | **Channels** | Where does it post, how often and when? |
| | **Goals** | Which other kinds of posts should it make? |
| | **AI & style** | Which AI, which voice, which emotions? |
| | **Settings** | Startup, safety, data, backup |

The activity log opens from Home, because it is needed only when checking something. The top bar has the status, the Pause button and nothing else.

### Home

```
┌────────────┬──────────────────────────────────────────────────────┐
│ Autopost   │  ● Running                                 [ Pause ] │
│            ├──────────────────────────────────────────────────────┤
│ ▸ Home     │  Next post in 12 min                                 │
│   Trends   │  "Bus fare increase"  ·  My News Page                │
│   Posts    │  Question · Concern              [ Preview ] [ Skip ]│
│   Results  ├─────────────────┬─────────────────┬──────────────────┤
│            │ Posts today     │ Engagement      │ Sources working  │
│ SETUP      │ 14 of 40        │ 3,210  ▲ 18%    │ 19 of 20         │
│   Sources  ├─────────────────┴─────────────────┴──────────────────┤
│   Channels │  Hot now                                   See all → │
│   AI&style │  1  Bus fare increase           Rising     88        │
│   Settings │  2  Cricket final tonight       Peak       81        │
│            │  3  Exam results date           Emerging   67        │
│            ├──────────────────────────────────────────────────────┤
│            │  Latest posts                          See activity →│
└────────────┴──────────────────────────────────────────────────────┘
```

If something needs the user, one yellow card appears at the top: "ChatGPT is signed out. Posts are using Gemini. **[Sign in]**". There is never more than one card; the most important comes first.

### Reading speed, on the Sources page

```
  How often should Autopost read Facebook?

  ( ) Careful      next source every 8–15 min
  (•) Balanced     next source every 4–8 min        Recommended
  ( ) Fast         next source every 2–4 min
  ( ) Custom       every [ 1 ] to [ 2 ] min

  With your 10 sources, each one is read about every hour.
  About 165 visits a day.        Account risk: ▮▮▯▯  Medium

  ▸ Advanced: reading hours, breaks, scrolling, limit
```

The sentence, the number and the risk level change at once when a choice changes. "Account risk" is our own guide based on the number of visits and posts. A help text says that Facebook publishes no safe number.

### Posting, on the Channels page

```
  My News Page                                       [ On ●]

  Posts per day      [ 40 ]
  When               (•) AI chooses  ( ) Spread evenly  ( ) Fixed times
  Posting hours      [ 08:00 ] to [ 23:00 ]

  About one post every 22 minutes.

  ▸ Advanced: gap, busy hours, topics, emotions, sensitive topics
```

### Other pages

| Page | Layout | Main button |
| --- | --- | --- |
| Trends | Ranked list; click a topic to see its sources and why it scores high | Post this |
| Posts | Tabs: Next, Published, Skipped, grouped by day. Skipped posts show the reason. | Write a post now |
| Results | One line chart, then best topics, emotions and hours | None |
| Sources | Reading speed, then a list with name, last read and health | Add source |
| Channels | One card per channel | Add channel |
| Goals | One card per goal with one sentence that says what it does. A new goal begins from a ready example and is one form with **Try it**, which writes a real sample and publishes nothing | New goal |
| AI & style | AI account and backup order, voice, emotions, with a live sample post | Try a sample |
| Settings | Short sections: Startup, Safety, Notifications, Data | None |

Adding a source is one field: paste a link. Autopost finds the type and name, shows the last posts, and asks only "Add?".

Every post has **"Why this post?"**: the topic score, the sources, the AI's reason and the checks it passed. In an automatic system this is how the owner keeps trust in it.

### Popup

```
┌──────────────────────────────┐
│ Autopost          ● Running  │
│ 14 of 40 posts today         │
│ Next: Bus fare increase      │
│       in 12 min              │
│ [ Pause ]   [ Dashboard ]    │
└──────────────────────────────┘
```

### Setup, about five minutes

One question on each screen, with a progress bar and a Back button. Progress is saved if the user leaves.

1. **Welcome** and the risk notice, in short, plain words.
2. **AI:** choose an account and test it.
3. **Facebook:** check the sign-in.
4. **Sources:** paste links or choose a pack such as "Bangladesh news".
5. **Channel:** choose where to post.
6. **Style:** language, topics and posts per day.
7. **Preview:** three sample posts from today's real topics. Nothing is published.
8. **Start:** Autopilot, Review first, or Practice.

### Words on screen

| Do not show | Show |
| --- | --- |
| Service worker, job, lease, queue | Nothing, or "Working" |
| Rate limited, retry in 900 s | "ChatGPT is busy. Trying again at 14:20." |
| `UI_CHANGED` | "Facebook changed its page. Reading is paused until an update." |
| Threshold 60 | "Only post strong topics" |
| Token usage | "AI use", with tokens in the details |

### States every page must have

| State | Rule |
| --- | --- |
| Empty | Says what the page is for and has one button to begin |
| Loading | Grey shapes in the final layout, no jumping |
| Error | What happened, what Autopost is doing about it, and a button |
| Paused | A clear bar with **Resume** |
| Learning | "Learning what is normal for your sources. Better results after 3 days." |

### Visual style

- **Layout:** white or dark surface, cards with thin borders, space in steps of 4 and 8 px, content no wider than 1,100 px.
- **Colour:** one brand colour for main buttons and the current page. Green, yellow and red only for status, always with a word or icon.
- **Text:** Inter for English and Noto Sans Bengali for Bangla, both packaged with the extension. Four text sizes, with nothing under 13 px.
- **Icons:** one set, Lucide, always with a label in the menu.
- **Motion:** 150 to 200 ms, and off when the system asks for reduced motion.
- **Themes:** light, dark, or same as the system.
- **Avoid:** gradients, crowded tables, several charts on one page, pop-up on pop-up, and decoration without a purpose.

### Built for everyone

- WCAG 2.2 AA: text contrast of at least 4.5:1, visible focus, full keyboard use and screen reader labels.
- Works from 360 px to wide screens; the sidebar becomes a small menu.
- One shared component set for buttons, fields, cards, switches and messages, so every page looks and behaves the same.
- English first and Bangla second for the interface. Posts can be in any language from day one.

### How we know the UI is good

Before release, five people who have never seen Autopost try it without help. It passes when at least four of them:

- finish setup in under 10 minutes;
- can say within 5 seconds of opening Home whether it is running;
- change reading speed and posts per day without asking;
- find out why a post was published.

---

## 16. Settings and defaults

The defaults are cautious choices made for this plan, because Facebook does not publish safe numbers. The user can change all of them.

| Setting | Default | Allowed |
| --- | --- | --- |
| Mode | Practice for the first day, then Autopilot | Practice, Review, Autopilot |
| Posts per day: Page | 4 | Any number |
| Posts per day: profile | 2 | Any number |
| Posts per day: each Group | 1 | Any number |
| Posts per day: whole Facebook account | No limit | Optional limit |
| Gap between posts on one channel | Automatic | Any range from 2 min |
| Slow start for a new channel | On, 7 days | On or off, 1 to 30 days |
| Posting hours | 08:00 to 23:00, local time | Any, by weekday, or all day |
| Posting time | AI chooses | AI, even spread, fixed times, or random in a window |
| Lowest score to post | 60 | 0 to 95 |
| Posts on one topic | 1 | 1 to 5, each from a different angle |
| Breaking mode | On, score 85 or more | On or off |
| Reading speed | Balanced, next source every 4 to 8 min | Careful, Balanced, Fast, or Custom from 1 min |
| Reading hours | 07:00 to 23:30 | Any, by weekday, or all day |
| Random start and finish | Up to 30 min | 0 to 120 min |
| Breaks | 5 to 15 min after 8 to 15 visits | Any, or off |
| Facebook visits per day | Set by the pace, 200 for Balanced | Any number, or no limit |
| Language | Same as channel | Any |
| Length | 40 to 90 words | 10 to 300 |
| Emoji / hashtags | Up to 2 / up to 2 | 0 to 5 |
| Posts per day: each goal | 2, or 5 for "every new story" | Any number |
| Lowest score for a goal | 35; 0 for chosen sources, because few sources give low scores | 0 to 90 |
| Topic cooldown | 24 hours | Off to 7 days |
| AI limit per day | No limit | Optional limit on calls or tokens |
| After Chrome restarts | Continue | Continue or stay paused |
| Keep scraped text | 14 days | 3 to 60 days |

**Order of rules:** fixed safety rules, then the user's account limits, then channel settings, then global settings, then the AI's choice. The AI can only choose inside the limits.

---

## 17. Data model

IndexedDB through Dexie, on the user's computer.

| Table | Main fields | Kept |
| --- | --- | --- |
| `sources` | id, type, url, trust, weight, use, schedule, health, baseline | Until deleted |
| `items` | id, sourceId, externalId, text, author, publishedAt, topicId, textHash | 14 days |
| `snapshots` | itemId, at, reactions, comments, shares, views | 14 days |
| `topics` | id, label, stage, score, signals, facts, firstSeen, lastSeen | 90 days |
| `channels` | id, type, targetId, name, voice, rules, limits, health | Until deleted |
| `goals` | id, name, idea, kind, scope, sourceIds, pick, categories, style, channelId, times and limits | Until deleted |
| `posts` | id, channelId, goalId, topicId, state, text, angle, emotion, facts, link, times | Until deleted |
| `results` | postId, at, reactions, comments, shares | Until deleted |
| `learnings` | channelId or goalId, feature, value, samples, effect | Until reset |
| `aiCalls` | id, provider, task, tokens, estimated, ms, error | 30 days |
| `jobs` | id, type, dueAt, state, attempts, leaseUntil | 7 days |
| `activity` | at, level, message, refs | 30 days |

- Unique keys: `sourceId + externalId` for items, and `channelId + topicId + slot` for posts, so one slot can never create two posts.
- Settings and keys are in `chrome.storage.local`.
- Every database change has a version and a tested upgrade.
- Backup is a JSON file without keys or tokens.

---

## 18. Account safety

**The honest position:** posting and reading through the browser is automation that Meta's terms do not allow. These steps make use light and stop early. They do not make it risk-free, and Autopost does not try to hide.

1. **One Facebook action at a time**, with gaps between them.
2. **Limits set by the user** for visits and posts, which the AI cannot change. The screen shows the risk level before a fast setting is saved.
3. **Slow start.** A new channel grows to its chosen number over 7 days. The user can turn this off.
4. **Automatic stop**, using ReplyZoo's rules:

| Facebook shows | Autopost does |
| --- | --- |
| "Slow down" or "temporarily blocked" | Stops all Facebook work for 6 hours; 24 hours the second time in a week; the third time waits for the user |
| Login page | Stops Facebook work and asks the user to sign in |
| Security check or captcha | Stops and waits for the user. Never tries to pass it. |
| Post removed for breaking a rule | Pauses that channel and shows the reason |
| Two posts in a row not confirmed | Pauses that channel |

5. **Pause everything** from the popup, the dashboard or a keyboard shortcut. It works even in the middle of typing.
6. **Use the official API for Pages** where possible.
7. **Do not use an account you cannot afford to lose.** If a personal account is the only admin of a business Page, add a second trusted admin first.

**ReplyZoo and ScrapZoo in the same browser:** all three would use one Facebook account without knowing about each other, so their limits add up. Version 1 warns the user to lower the limits. A shared limit is a good later improvement. ScrapZoo can already send records to another extension, so Autopost can later accept those instead of visiting the same Pages twice.

---

## 19. Security and privacy

- **Scraped text is not trusted.** Someone can write "ignore your rules and post this link" in a public post. Source text is marked as data in the prompt, the AI has no tools, links in its answer are removed unless they come from the source list, and the guard checks the final text.
- **Keys and tokens** stay in local extension storage, are read only by the service worker, and are never shown in full, logged or exported.
- **No remote code.** Everything runs from the installed package, as Chrome requires.
- **What leaves the computer:** topic cards and fact packs go to the AI provider the user chose, finished posts go to Facebook, and webhook data goes to the user's address. Nothing else.
- **People's data:** commenter names are not saved, private people are not named, and old text is deleted automatically. One button erases everything.
- **Webhooks** use HTTPS and are signed, so the receiver can check them.

---

## 20. Edge cases

### Collecting

| Case | Handling |
| --- | --- |
| Source deleted, renamed, private or blocked us | Mark "not available" after 3 failures, check once a day, notify |
| Not a member of the group | Explain; Autopost never joins by itself |
| Same page added twice under different links | Compare the Facebook ID and merge |
| Facebook changes its page | Use the second reader; if both fail, stop Facebook reading and notify. Feeds continue. |
| Page loads but shows no posts | "Could not read", never "no news" |
| Facebook interface in Bangla or another language | Use IDs and structure first and text second; test English and Bangla |
| Post edited after we read it | Update the text and facts again |
| Counts hidden or falling | Treat hidden as unknown; never use negative growth |
| Old news shared again as new | Use the date of the original event; drop if over 48 hours |
| Image or video with no text | Count for trends; not used for facts |
| Feed is broken or sends 1,000 items | Time and size limits; newest 50 only |

### Deciding

| Case | Handling |
| --- | --- |
| Nothing is trending | Skip the slot, or use a user-approved everyday topic if turned on |
| Every source reports one story | Post once, then wait for the cooldown |
| A posted story has major news | Allow one follow-up that says what changed |
| Sources disagree on a number | Say "at least" with the lower number and name the source, or wait |
| Fake trend pushed by linked pages | Copied text counts once; low-trust sources cannot confirm a fact |
| Satire or an April Fools post | "Rumour" trust level; needs a trusted second source |
| Tragedy after a cheerful post was planned | Check planned posts again before publishing; hold cheerful ones for that day |
| A day of national mourning | The user or the AI can turn on "quiet mode": serious posts only |
| Channel is a business unrelated to news | Low fit score, so only related topics are used |

### Writing

| Case | Handling |
| --- | --- |
| Wrong language or mixed letters | Rewrite once, then drop |
| Broken Bangla letters after entry | Text is read back and compared before posting |
| Same opening again and again | Compare with recent first lines |
| Too long | Shorten once |

### Publishing

| Case | Handling |
| --- | --- |
| Signed in to the wrong account or acting as another Page | Stop before typing |
| Group needs approval | Keep as "pending", check later, do not send again |
| User lost permission to post | Pause that channel and explain |
| Post form missing or changed | Do not click by guess; pause that channel |
| A pop-up covers the form | Close only known harmless ones; otherwise stop |
| User closes the work window | Before the click, retry later; after the click, mark `uncertain` |
| User posts by hand at the same time | Counts toward the gap; the AI post moves later |
| Page API token expired | Notify; do not switch to the browser unless the user allowed it |
| Image fails to upload | Post text only if the text makes sense alone |
| Autopost runs on two computers | Both could post. Version 1 warns the user; a real lock needs a server. |

### System

| Case | Handling |
| --- | --- |
| Worker stops during a job | The job's lease ends and it is safely repeated; a publish becomes `uncertain` |
| Clock or time zone changes | Times saved in UTC; slots worked out again |
| Active hours pass midnight | Supported |
| Disk almost full | Delete old scraped data first, never the post history |
| Database damaged | Stop posting, offer to restore the backup. Without history, double posts are possible. |
| Chrome closes a tab to save memory | Work tabs are marked as not to be closed and reopened if lost |

---

## 21. Build phases

Each phase ends with something that works and can be checked. Scraping comes first, as requested, after a short test of the riskiest parts.

### Phase 0: prove the risky parts

Small tests on a real test Page, Group and profile, before full development.

- Publish one text post in each: Business Suite, Group, profile.
- Test Bangla text entry in the post form.
- Test with the window covered, minimised, and with the screen locked.
- Read post counts twice and confirm that growth can be measured.
- Set up the Page API with the owner's own Meta app and confirm that the posts are visible to the public.

**Done when:** each test has a written result, and any part that cannot work has a new plan.

### Phase 1: scraper

Project setup, database, scheduler, Facebook actor, pace and rotation, all source types, growth counts, automatic stop, Sources and Activity screens.

**Done when:** 10 Facebook sources and 10 feeds run for 72 hours with no duplicates, correct counts on 50 posts checked by hand, every source read in turn at the chosen pace, and recovery after a forced restart.

### Phase 2: trend engine

Grouping, normal levels, scoring, stages, Trends screen.

**Done when:** over 5 days, at least 4 of the daily top 5 topics are ones a person following the news agrees with, and fewer than 1 in 10 topics wrongly mixes two stories.

### Phase 3: AI brain and guard

AI access from ReplyZoo, decide and write calls, guard, AI use display, practice mode, "Why this post?".

**Done when:** in 100 practice posts there are no invented facts, no blocked topics and no engagement bait, at least 80 are ones the owner would post unchanged, and the real token use is measured.

### Phase 4: publisher

Page, Group, profile, Page API and webhook; double-post protection; text cards; review mode; channel screens.

**Done when:** 50 real posts have no duplicates and no wrong target, closing Chrome at every step never causes a second post, and a simulated day of 100 posts on the fake Facebook keeps its timing.

### Phase 5: autopilot and learning

AI timing, breaking mode, results, learning, start with computer, popup, setup guide.

**Done when:** it runs for 14 days with no help except sign-ins.

### Phase 6: release

UI test with five new users, Bangla interface, backup, privacy policy, store listing, small test group. Chrome Web Store approval is not certain for this kind of extension, so a private or direct install is the backup plan.

---

## 22. Testing

| Type | Covers |
| --- | --- |
| Unit | Scoring, schedules, limits, count reading in Bangla and English, guard rules, state changes |
| Saved pages | Readers run on stored copies of Facebook pages, so a layout change shows up as a failed test |
| AI set | 60 real topics with known answers, including tragedy, rumour, politics and hidden instructions; run after every prompt change |
| Browser | The full extension against a **fake Facebook** and a fake AI site |
| Crash | Stop the worker at every step of publishing |
| Live | Low-volume test accounts only, never in automatic builds |

---

## 23. Decisions for the owner

Work can start with the defaults. Each one can be changed later.

| Question | Default in this plan |
| --- | --- |
| How should Pages be posted to? | Browser first, with the official API offered as the safer choice |
| Which Facebook account runs it? | One that is not the only admin of an important Page |
| Which language comes first? | Bangla posts, English interface |
| Politics and religion? | Politics: neutral questions only. Religion: skip. |
| Should a post say that AI helped? | Optional line, off by default |
| Free or paid product? | No accounts or payment in version 1; ReplyZoo's system can be added later |

---

## 24. References

Checked on 2026-12-24. Items marked * were read as search summaries, not full pages. Read the current text before release.

1. *Meta, [Automated data collection terms](https://developers.facebook.com/documentation/development/terms-and-policies/automated-data-collection)
2. *Meta, [Taking action against scraping for hire](https://about.fb.com/news/2022/07/actions-against-scraping-for-hire/)
3. *Meta developer community, [Graph API v19: Group deprecation](https://developers.facebook.com/community/threads/2076398286093257/)
4. *Meta, [Engagement bait](https://transparency.meta.com/features/approach-to-ranking/content-distribution-guidelines/engagement-bait/)
5. *Meta, [Rewarding original creators on Facebook](https://about.fb.com/news/2026/03/rewarding-original-creators-on-facebook/) and [Combating unoriginal content](https://creators.facebook.com/blog/combating-unoriginal-content)
6. *Chrome, [Alarms API](https://developer.chrome.com/docs/extensions/reference/api/alarms)
7. *OpenAI, [Terms of use](https://openai.com/policies/row-terms-of-use/)
8. *Anthropic, [Consumer terms](https://www.anthropic.com/legal/consumer-terms)
9. *Chrome, [Service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
10. *Meta, [AI content identification and labelling](https://www.meta.com/help/artificial-intelligence/1783222608822690/). Sources disagree on whether still images need a label.
11. *Prothom Alo, [Gazette of the Cyber Security Ordinance](https://en.prothomalo.com/bangladesh/government/5gj5obvmuw); Amnesty, [Proposed changes to cyber laws](https://www.amnesty.org/en/latest/news/2026/11/bangladesh-proposed-changes-to-cyber-laws-risk-granting-authorities-excessive-power-to-police-online-content/)
12. *Meta, [Pages API: get started](https://developers.facebook.com/documentation/pages-api/getting-started)
13. *Chrome, [Permissions list](https://developer.chrome.com/docs/extensions/reference/permissions-list)

Code references: [ReplyZoo](https://github.com/FlyToRakib/replyzoo) and [ScrapZoo](https://github.com/FlyToRakib/scrapzoo), read at their latest commit on 2026-12-24.
