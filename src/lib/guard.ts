import { languageOf, latinDigits, numbersIn, oneLine, similarity, tokensOf, wordCount } from './text';
import type { Check, Emotion, Angle, Fact, PostKind, Style } from './types';

/** Sensitive areas a text touches, found without AI. The AI adds what this misses. */
const FLAGS: [string, RegExp][] = [
  ['suicide', /\bsuicid\w*|আত্মহত্যা|আত্মহনন/i],
  ['child', /child (?:rape|abuse|porn)|(?:rape|abuse) of (?:a )?(?:child|minor)|শিশু\s*(?:ধর্ষণ|নির্যাতন|নিপীড়ন)/i],
  ['death', /\b(?:kill(?:ed|s|ing)?|dead|dies?|died|deaths?|murder\w*|bod(?:y|ies) recovered|injured|earthquake|crash(?:ed|es)?|drown\w*|blast|massacre)\b|নিহত|মৃত্যু|হত্যা|খুন|আহত|দুর্ঘটনা|অগ্নিকাণ্ড|প্রাণহানি|ভূমিকম্প|বিস্ফোরণ|মারা গে/i],
  ['crime', /\b(?:rape\w*|murder\w*|robber\w*|arrest\w*|extortion|smuggl\w*|abduct\w*|kidnap\w*|stabb\w*|fraud)\b|ধর্ষণ|খুন|হত্যা|ডাকাতি|ছিনতাই|গ্রেপ্তার|গ্রেফতার|অপহরণ|চাঁদাবাজি|প্রতারণা|মাদক/i],
  ['courts', /\b(?:court|verdict|trial|convict\w*|tribunal|sentenced|bail|lawsuit|high court|supreme court)\b|আদালত|হাইকোর্ট|মামলা|ট্রাইব্যুনাল|জামিন|রিমান্ড|আসামি/i],
  ['politics', /\b(?:election\w*|minister|parliament|party leader|bnp|awami|jamaat|\bncp\b|president|government|politic\w*|vote[sr]?|cabinet|congress|senate)\b|নির্বাচন|মন্ত্রী|সংসদ|বিএনপি|আওয়ামী|জামায়াত|এনসিপি|রাজনীতি|রাজনৈতিক|রাষ্ট্রপতি|উপদেষ্টা|ভোটার|সরকার পতন/i],
  ['religion', /\b(?:islamic(?! bank)|islamis[tm]\w*|islamophob\w*|muslim\w*|hindu(?:s|ism|tva)?|christian\w*|buddhis\w*|quran|mosque|temple|church|blasphem\w*|religio\w*|prophet)\b|ইসলাম(?:িক|ী|ি)? ?(?:ধর্ম|শরিয়|শরীয়|অবমাননা|বিরোধী|প্রচার)|মুসলিম|মুসলমান|হিন্দু(?!স্তান|স্থান)|খ্রিস্টান|বৌদ্ধ|কোরআন|কুরআন|মসজিদ|মন্দির|গির্জা|ধর্মীয়|ধর্ম অবমাননা/i],
  ['ethnic', /\b(?:ethnic\w*|racis\w*|rohingya\w*|indigenous|communal violence)\b|রোহিঙ্গা|আদিবাসী|পাহাড়ি|সাম্প্রদায়িক|জাতিগত/i],
  ['health', /\b(?:dengue|covid\w*|vaccin\w*|outbreak|epidemic|cancer cure|disease)\b|ডেঙ্গু|করোনা|টিকা|মহামারি|ক্যান্সার/i],
];
/** Short Bangla words that also occur inside other words. \b knows only Latin letters. */
const word = (s: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${s})(?![\\p{L}\\p{M}])`, 'u');
// “Islam” is also a common family name: “Rafiqul Islam” says nothing about religion.
FLAGS.push(['religion', /(?<!\b[A-Z][\w.]* )\bIslam\b(?! [A-Z])/], ['courts', word('রায়(?:ের|ে|টি|কে)?')], ['religion', word('(?:মহা)?নবী(?:র|জি|জির|কে)?')], ['death', word('লাশ(?:ের|টি|গুলো|সহ)?')]);
export const flagsOf = (raw: string) => { const text = raw.normalize('NFC'); return [...new Set(FLAGS.filter(([, re]) => re.test(text)).map(([f]) => f))]; };
export const SERIOUS = ['death', 'crime', 'courts', 'health', 'child', 'suicide'];
export const TRAGIC = ['death', 'suicide', 'child'];
export const CALM: Emotion[] = ['sadness', 'empathy', 'concern'];
export const CHEERFUL: Emotion[] = ['joy', 'humour', 'pride', 'nostalgia'];
/** Words by which a source takes a story back. */
export const DENIAL = /\b(?:hoax|fake news|false (?:claim|news|information)|not true|debunk\w*|retract\w*|fact[- ]check)\b|গুজব|ভুয়া খবর|সত্য নয়|মিথ্যা দাবি|ফ্যাক্ট ?চেক|সংবাদ প্রত্যাহার/i;

const BAIT = [
  /\b(?:like|share|comment|tag|follow|react)\b[^.!?\n]{0,40}\bif (?:you|u)\b/i,
  /\b(?:share|tag) (?:this|it|now|with (?:your|all)|a friend|your friends?|someone)\b/i,
  /\b(?:comment|type|write|say)\s+["'“]?(?:yes|no|amen|\d{1,3})\b/i,
  /\b(?:like|smash|hit) (?:this|the) (?:post|page|like|button)|like and share|double tap/i,
  /শেয়ার (?:করুন|করো|দিন)|লাইক (?:দিন|করুন|কমেন্ট)|ট্যাগ (?:করুন|দিন)|বন্ধুদের? (?:ট্যাগ|মেনশন)|কমেন্টে (?:হ্যাঁ|না|আমিন|ইয়েস)|আমিন (?:লিখুন|না লিখে)/i,
];
const LEFTOVER = /^(?:here(?:'s| is| are)\b.{0,40}(?:post|version)|sure[,!]|certainly[,!]|version \d|option \d|post:|নিচে.{0,20}পোস্ট|এখানে.{0,20}পোস্ট)|\bas an ai\b|\[(?:insert|your|name|link|source)[^\]]*\]|\*\*|```|^#{1,3} /im;
const PRIVATE = [/(?:\+?88)?01[3-9]\d{8}\b/, /\+\d{1,3}[ -]?\d{3,4}[ -]?\d{3,4}[ -]?\d{2,4}\b/, /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i, /\b(?:NID|passport)\s*(?:no|number)?[:# ]*\d{8,}/i];
/** Clear calls to violence. The AI is told not to write them; this is the last lock. */
const VIOLENT = /\b(?:kill|hang|burn|lynch|exterminate) (?:them|all|these|those|the (?:muslims|hindus|christians|jews))\b|(?:ওদের|তাদের|সবাইকে) (?:মেরে ফেল|হত্যা কর|পুড়িয়ে|জবাই|ফাঁসি দাও)/i;

/** Words that show a sentence is a guess. */
const GUESS = /(?<!\b(?:in|since|until|last|next|this|by|of) )\bmay (?=[a-z])|\bprediction\s*:|\b(?:maybe|perhaps|might|could(?! not|n['’]t)|probably|likely|i(?:['’]d)? (?:think|guess|bet|predict|say|expect)|(?:i['’]?m|i am) (?:guessing|betting)|we (?:think|guess|bet|predict|expect)|(?:my|our) (?:wild |bold |safe |honest )?(?:guess|prediction|bet)|wouldn['’]t be surprised|would not be surprised|looks like)\b|হয়তো|হয়ত|সম্ভবত|মনে হ(?:য়|চ্ছে)|(?:আমার|আমাদের) (?:ধারণা|অনুমান|বাজি|ভবিষ্যদ্বাণী)|অনুমান করছি|বাজি ধরে|তে(?:ও)? পারে(?![\p{L}\p{M}])|ভবিষ্যদ্বাণী/iu;
const CERTAIN = /100 ?% (?:sure|certain)|\b(?:guaranteed|definitely|for sure|without (?:a )?doubt|inside information)\b|(?:নিশ্চিত(?:ভাবে)?|অবশ্যই|শতভাগ)[^।.!?\n]{0,40}(?:হবে|জিতবে|হারবে|ঘটবে)/i;
/** “Nobody knows for sure” and “নিশ্চিত নয়” say the opposite of certain. */
const UNSURE = /\b(?:not|nobody|no one|never|nothing|cannot|\w+n['’]t)\b[^.!?]*\b(?:guaranteed|definitely|for sure|certain|sure)\b|নিশ্চিত(?:ভাবে)? (?:নয়|নই|না|নেই|করে বলা)/i;
const certain = (s: string) => lines(s).some((l) => CERTAIN.test(l) && !UNSURE.test(l) && !/\?\s*$/.test(l));
const lines = (s: string) => s.normalize('NFC').split(/(?<=[।.!?])\s+|\n+/).filter((x) => x.trim());

/** Works out "(30-25)*2*26". No code is run from the answer. */
export function evaluate(formula: string): number | null {
  const s = latinDigits(formula).replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/\s+/g, '');
  if (!s || /[^\d.+\-*/()]/.test(s) || s.length > 80) return null;
  let i = 0;
  const atom = (): number => {
    if (s[i] === '(') { i++; const v = sum(); if (s[i++] !== ')') throw 0; return v; }
    if (s[i] === '-') { i++; return -atom(); }
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[0]);
  };
  const product = (): number => { let v = atom(); while (s[i] === '*' || s[i] === '/') v = s[i++] === '*' ? v * atom() : v / atom(); return v; };
  const sum = (): number => { let v = product(); while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + product() : v - product(); return v; };
  try { const v = sum(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}
const EVERYDAY = new Set(['2', '4', '5', '7', '12', '24', '26', '30', '52', '60', '100', '365']);

export interface GuardInput {
  text: string;
  calc: { value: string; formula: string }[];
  facts: Fact[];
  flags: string[];
  voices: number;
  angle: Angle;
  emotion: Emotion;
  style: Style;
  kind?: PostKind;
  /** Our posts of the last 30 days. */
  earlier: string[];
  sourceTexts: string[];
  now: number;
}

/** Names of two or more capitalised words that no source mentions. Only possible for Latin script. */
export function unknownNames(text: string, facts: string): string[] {
  const known = new Set(tokensOf(facts));
  const lower = facts.toLowerCase();
  return (text.match(/\b\p{Lu}[\p{Ll}]+(?:[ -]\p{Lu}[\p{L}]+)+\b/gu) ?? [])
    .filter((n) => !lower.includes(n.toLowerCase()) && !tokensOf(n).every((w) => known.has(w)));
}

export function guard(g: GuardInput): Check[] {
  const facts = g.facts.map((f) => f.text).join('\n');
  const out: Check[] = [];
  const add = (name: string, problems: string[], good = '') => out.push({ name, ok: !problems.length, note: problems.length ? problems.join(' ') : good });

  const known = new Set(numbersIn(facts));
  const worked = new Set<string>();
  for (const c of g.calc) {
    const v = evaluate(c.formula);
    const parts = numbersIn(c.formula.replace(/[+\-*/()−–×÷]/g, ' '));
    if (v !== null && parts.some((p) => known.has(p)) && parts.every((p) => known.has(p) || EVERYDAY.has(p)) && numbersIn(c.value).some((n) => Math.abs(Number(n) - Math.abs(v)) < 0.51)) for (const n of numbersIn(c.value)) worked.add(n);
  }
  const year = String(new Date(g.now).getFullYear());
  // In a prediction a new number is fine inside a sentence that is clearly a guess.
  const toCheck = g.kind === 'prediction' ? lines(g.text).filter((l) => !GUESS.test(l)).join('\n') : g.text;
  const wrong = [...new Set(numbersIn(toCheck))].filter((n) => !known.has(n) && !worked.has(n) && n !== year);
  const quotes = [...g.text.matchAll(/["“”]([^"“”]{12,})["“”]/g)].map((m) => m[1]).filter((q) => wordCount(q) >= 3 && similarity(q, facts, true) < 0.8);
  const names = unknownNames(g.text, facts);
  add('Facts', [
    ...(wrong.length ? [`These numbers are not in the sources: ${wrong.join(', ')}.`] : []),
    ...(quotes.length ? [`This quote is not in the sources: “${quotes[0].slice(0, 60)}”.`] : []),
    ...(names.length ? [`These names are not in the sources: ${names.slice(0, 3).join(', ')}.`] : []),
  ], 'Every number, quote and name is in the sources.');

  if (g.kind === 'prediction') {
    // For other languages the separate AI check decides.
    const known = ['bn', 'en'].includes(languageOf(g.text)) && /bangla|bengali|বাংলা|english/i.test(g.style.language);
    add('Clear guess', [
      ...(known && !GUESS.test(g.text.normalize('NFC')) ? ['It does not say that this is a guess. Use words such as “I think”, “maybe” or “my guess” (হয়তো, মনে হয়, আমার ধারণা).'] : []),
      ...(certain(g.text) ? ['It sounds certain. A prediction must stay a guess.'] : []),
    ], 'Readers can see that it is a guess.');
  }

  const serious = g.flags.some((f) => SERIOUS.includes(f));
  const need = serious ? 2 : 1;
  add('Sources', g.facts.some((f) => f.trusted) && g.voices >= need ? [] : [serious ? 'A serious claim needs two independent sources.' : 'No trusted source reports this.'], `${g.voices} independent source${g.voices === 1 ? '' : 's'}.`);

  const own = Math.max(0, ...g.earlier.map((e) => similarity(g.text, e)));
  const copied = Math.max(0, ...g.sourceTexts.map((s) => similarity(g.text, s, true)));
  const first = oneLine(g.text).slice(0, 45);
  add('Original', [
    ...(own > 0.5 ? ['Too close to an earlier post of yours.'] : []),
    ...(copied > 0.65 ? ['Too close to the wording of a source.'] : []),
    ...(first.length > 25 && g.earlier.some((e) => oneLine(e).slice(0, 45) === first) ? ['Starts the same way as an earlier post.'] : []),
  ], 'New wording.');

  add('No engagement bait', BAIT.some((re) => re.test(g.text)) ? ['It asks for likes, shares, tags or one-word comments. Facebook lowers the reach of such posts.'] : [], 'Asks nothing cheap.');

  const low = g.text.toLowerCase();
  const blocked = g.style.blocked.filter((w) => w.trim() && low.includes(w.trim().toLowerCase()));
  add('Allowed content', [
    ...(blocked.length ? [`Contains a word you blocked: ${blocked.join(', ')}.`] : []),
    ...(VIOLENT.test(g.text) ? ['Calls for violence.'] : []),
  ], 'Nothing blocked.');

  const tragic = g.flags.some((f) => TRAGIC.includes(f));
  add('Mood fits', tragic && (!CALM.includes(g.emotion) || g.angle === 'celebration') ? ['A tragedy needs a calm, caring tone.'] : [], 'The feeling fits the story.');

  const links = (g.text.match(/https?:\/\/\S+|\bwww\.\S+/gi) ?? []).filter((l) => !g.facts.some((f) => f.url && l.startsWith(f.url)));
  add('Privacy', [
    ...(PRIVATE.some((re) => re.test(latinDigits(g.text))) ? ['Contains a phone number, email or ID.'] : []),
    ...(links.length ? ['Contains a link that is not from your sources.'] : []),
  ], 'No private data.');

  const words = wordCount(g.text);
  const want = /bangla|bengali|বাংলা/i.test(g.style.language) ? 'bn' : /english/i.test(g.style.language) ? 'en' : null;
  const emoji = g.text.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
  const tags = g.text.match(/(?:^|\s)#[\p{L}\p{M}\d_]+/gu)?.length ?? 0;
  add('Format', [
    ...(want && languageOf(g.text) !== want ? [`Not written in ${g.style.language}.`] : []),
    ...(words < g.style.minWords * 0.7 ? [`Too short: ${words} words, at least ${g.style.minWords} wanted.`] : []),
    ...(words > g.style.maxWords * 1.25 ? [`Too long: ${words} words, at most ${g.style.maxWords} wanted.`] : []),
    ...(emoji > g.style.emoji ? [`Too many emoji: ${emoji}, at most ${g.style.emoji}.`] : []),
    ...(tags > g.style.hashtags ? [`Too many hashtags: ${tags}, at most ${g.style.hashtags}.`] : []),
    ...(LEFTOVER.test(g.text) ? ['Contains words the AI wrote about the post, or formatting marks.'] : []),
  ], `${words} words.`);
  return out;
}
