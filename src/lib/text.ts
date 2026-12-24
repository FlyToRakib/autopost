const BN = '০১২৩৪৫৬৭৮৯';
/** Bangla digits as Latin ones; everything else unchanged. */
export const latinDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN.indexOf(d)));
export const clean = (s: string) => s.normalize('NFC').replace(/[\u200b\u2060\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').trim();
export const oneLine = (s: string) => clean(s).replace(/\s+/g, ' ');

export type Lang = 'bn' | 'en' | 'other';
export function languageOf(s: string): Lang {
  const letters = s.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return 'other';
  const bn = s.match(/[\u0980-\u09ff]/g)?.length ?? 0;
  if (bn / letters > 0.4) return 'bn';
  return (s.match(/[a-z]/gi)?.length ?? 0) / letters > 0.6 ? 'en' : 'other';
}

/** "1.2K", "১.২ হাজার", "12,345", "3 lakh" → number. */
export function parseCount(raw: string): number | undefined {
  const s = latinDigits(raw).replace(/,/g, '').toLowerCase();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(k|m|হাজার|লাখ|লক্ষ|মিলিয়ন|lakh|thousand|million)?/);
  if (!m) return undefined;
  const by: Record<string, number> = { k: 1e3, thousand: 1e3, হাজার: 1e3, m: 1e6, million: 1e6, মিলিয়ন: 1e6, lakh: 1e5, লাখ: 1e5, লক্ষ: 1e5 };
  return Math.round(Number(m[1]) * (by[m[2] ?? ''] ?? 1));
}

/** Every number in a text in one form: "১২,৫০০" and "12500" are the same number. */
export function numbersIn(s: string): string[] {
  return (latinDigits(s).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => String(Number(n.replace(/,/g, '')))).filter((n) => n !== 'NaN');
}

const STOP = new Set(
  ('the a an and or of to in on at for by with from is are was were be been has have had it its this that these those as not but he she they his her their we our you your i will would can could after before over under into about more most new says said say than also who what when where why how all up out no one two amid may if ' +
   'video photo news live update watch read latest today yesterday report reports breaking exclusive details link comment first ' +
   'ও এবং বা এর এ এই সেই ওই যে যা না নেই হয় হয়ে হয়েছে হচ্ছে হবে ছিল ছিলেন আছে করে করা করেছে করেছেন করতে করছে করবে করেন থেকে জন্য সঙ্গে সাথে মধ্যে পর পরে আগে তার তাদের তিনি তারা আমরা আমাদের আপনার কি কী কে কোন কোনো এক একটি একজন দুই নিয়ে দিয়ে বলে বলেছেন বলেন জানিয়েছেন জানান হলো হল গেছে গেল আর তবে কিন্তু যদি তাই আজ গতকাল বিস্তারিত ভিডিও ছবি খবর সর্বশেষ নতুন কমেন্টে লিংক প্রথম').split(' '),
);
const BN_END = /(গুলোর|গুলোতে|গুলো|দেরকে|দের|য়ের|টির|টিতে|টার|টাকে|ের|েরা|তে|কে|টি|টা|রা|র|ে)$/;

/** Words that carry meaning, with light endings removed so "ভাড়ার" and "ভাড়া" match. */
export function tokensOf(text: string): string[] {
  const out = new Set<string>();
  for (const w of latinDigits(clean(text).toLowerCase()).match(/[\p{L}\p{M}\d]+/gu) ?? []) {
    if (STOP.has(w)) continue;
    if (/^\d+$/.test(w)) { if (w.length >= 2) out.add(w); continue; }
    if (w.length < 3) continue;
    let t = w;
    if (/[\u0980-\u09ff]/.test(w)) { const s = w.replace(BN_END, ''); if (s.length >= 3) t = s; }
    else if (w.length > 4) t = w.replace(/(?:'s|ies|es|s|ing|ed)$/, (e) => (e === 'ies' ? 'y' : '')).slice(0, 14);
    if (!STOP.has(t)) out.add(t);
  }
  return [...out].slice(0, 60);
}

const grams = (s: string) => {
  const t = latinDigits(s.toLowerCase()).replace(/[^\p{L}\p{M}\d]+/gu, ' ').trim();
  const g = new Set<string>();
  for (let i = 0; i + 4 <= t.length; i++) g.add(t.slice(i, i + 4));
  return g;
};
/** 0 = different, 1 = the same wording. `contained`: how much of `a` is found in `b`. */
export function similarity(a: string, b: string, contained = false): number {
  const x = grams(a);
  const y = grams(b);
  if (!x.size || !y.size) return 0;
  let same = 0;
  for (const g of x) if (y.has(g)) same++;
  return contained ? same / x.size : same / (x.size + y.size - same);
}

export const wordCount = (s: string) => (s.match(/[\p{L}\p{M}\d]+(?:['’.-][\p{L}\p{M}\d]+)*/gu) ?? []).length;
export const estimateTokens = (s: string) => Math.ceil([...s].reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.27 : 0.75), 0));
export const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);
/** First sentences of a text, at most `n` characters. */
export function sentences(s: string): string[] {
  return oneLine(s).split(/(?<=[।.!?])\s+/).map((x) => x.trim()).filter((x) => x.length > 15);
}
