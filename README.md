# Autopost

A Chrome extension that reads the news and Facebook pages you choose, finds what people care about now, writes a post about it with AI, checks it and publishes it to your Facebook Page, Group or profile, or to a webhook.

The full design is in [docs/Autopost.md](docs/Autopost.md).

## Install

```bash
npm install && npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the folder `dist/chrome-mv3`.
3. The setup opens by itself and takes about five minutes.

Before setup, sign in to Facebook and to your AI (ChatGPT, Gemini, Claude, DeepSeek or Qwen) in the same Chrome. Choose **Practice** first to see everything run without publishing.

## Goals

Without any goal, Autopost posts about the strongest topics in your style. Add a **goal** for another kind of post, for example:

- political humour from all sources to your own profile;
- a funny post for each new story of one Facebook Page, to your group;
- a daily prediction to your Page.

Open **Goals**, choose a ready example, pick the sources, the style and the channel, press **Try it** to see a real sample, and start it. It then runs by itself. Each source is read once, however many goals use it, and a channel never gets one story twice.

Memes are text only. Jokes and predictions are never made about deaths, disasters, crime, courts, illness, children or religion, and jokes about politics are made only when you turn them on.

## Good to know

- **Risk:** Facebook's rules do not allow automatic reading and posting through a browser, and Facebook may limit or close an account that does it. Use an account you can afford to lose, or the official Pages API channel.
- Autopost works in its own Chrome window. Do not close it; you can put it behind other windows. The computer must be awake.
- When Facebook asks to slow down, all Facebook work rests for 6 hours, then 24 hours, then waits for you. Sign-in and security checks always wait for you.
- A post is never sent twice. If it is not certain that a post went out, Autopost looks for it on the page and asks you when it cannot find it.
- Keys, tokens and all data stay in the browser and are never in a backup file.
- `Alt+Shift+A` pauses and resumes.

## Webhook

Each post is sent as JSON with `event`, `id`, `text`, `topic`, `angle`, `emotion`, `score` and `sources`. With a secret, the header `X-Autopost-Signature: t=<seconds>,v1=<hex>` holds the HMAC-SHA256 of `<seconds>.<body>`.

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the extension with live reload |
| `npm run check` | Types, unit tests and build |
| `npm run test:e2e` | Uses the extension in real Chromium against fake Facebook, Business Suite, AI and news sites. Nothing real is reached. Screenshots go to `test-output` |
| `node tests/e2e/live.mjs` | Reads the real news pack (needs `npm run build:test`). Publishes nothing |

| Folder | Content |
| --- | --- |
| `src/lib/reader.ts`, `trends.ts` | Collecting and scoring |
| `src/lib/brain.ts`, `guard.ts` | Choosing, writing and checking |
| `src/lib/goals.ts` | What a goal may use, and saving goals |
| `src/lib/engine.ts`, `facebook.ts`, `channels.ts` | Timing, publishing, results |
| `src/facebook/composer.ts` | The Facebook post form |
| `src/ai` | AI accounts and API keys. `web/revoye` is copied; see its `SOURCE.md` |
| `src/ui` | Dashboard, setup and popup |
