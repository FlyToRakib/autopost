import { setEditorText } from '@/ai/web/revoye/editor';

// Runs in the work window's Facebook tab. It fills the post form and, as a separate step,
// presses Post once. It never guesses: when a part of the form is missing, it stops.

export type FillCode = 'OK' | 'NO_FORM' | 'DRAFT' | 'TEXT' | 'NO_BUTTON' | 'PAUSED' | 'AUDIENCE';
export interface FillResult { code: FillCode; audience: string }
export type SubmitCode = 'SENT' | 'PENDING' | 'NO_BUTTON' | 'UNKNOWN' | 'BLOCKED' | 'SLOW' | 'REMOVED';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const seen = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
const label = (e: Element) => (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
export const same = (a: string, b: string) => a.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim() === b.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();

async function until<T>(find: () => T | null | undefined | false, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = find();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(200);
  }
}
async function paused(): Promise<boolean> {
  try { return ((await chrome.storage.local.get('settings')).settings as { paused?: boolean } | undefined)?.paused === true; } catch { return false; }
}

const OPEN = /^(?:what.?s on your mind|write something|create a (?:public )?post|start a discussion|আপনি কী ভাবছেন|আপনার মনে কী|কিছু লিখুন|পোস্ট তৈরি করুন|একটি পোস্ট)/i;
const POST = /^(?:post|publish|পোস্ট করুন|পোস্ট|প্রকাশ করুন)$/i;
const NEXT = /^(?:next|পরবর্তী|এরপর)$/i;
const FORM = /create post|post|পোস্ট/i;

const editorIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[contenteditable="true"][role="textbox"], [contenteditable="true"][data-lexical-editor="true"], textarea[name="xhpc_message"]')]
  // A comment box is not a post box.
  .find((e) => seen(e) && !/comment|reply|message|মন্তব্য|কমেন্ট|উত্তর|search/i.test(`${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('aria-placeholder') ?? ''}`));

/** The part of the page that holds the post form: a dialog on facebook.com, the page itself in Business Suite. */
function form(): { root: HTMLElement; editor: HTMLElement } | null {
  for (const d of [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].reverse()) {
    const e = editorIn(d);
    if (e && FORM.test(`${d.getAttribute('aria-label') ?? ''} ${d.innerText.slice(0, 200)}`)) return { root: d, editor: e };
  }
  if (location.hostname === 'business.facebook.com') {
    const e = editorIn(document);
    if (e) return { root: document.body, editor: e };
  }
  return null;
}
const button = (root: HTMLElement, name: RegExp) => [...root.querySelectorAll<HTMLElement>('[role="button"], button')].find((b) => seen(b) && name.test(label(b)));
const enabled = (b: HTMLElement) => b.getAttribute('aria-disabled') !== 'true' && !(b as HTMLButtonElement).disabled;

function click(el: HTMLElement) {
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  el.dispatchEvent(new PointerEvent('pointerdown', o));
  el.dispatchEvent(new MouseEvent('mousedown', o));
  el.dispatchEvent(new PointerEvent('pointerup', o));
  el.dispatchEvent(new MouseEvent('mouseup', o));
  el.click();
}
const textOf = (e: HTMLElement) => (e instanceof HTMLTextAreaElement ? e.value : e.innerText);
function clear(e: HTMLElement) {
  e.focus();
  document.execCommand('selectAll');
  document.execCommand('delete');
  if (textOf(e).trim()) setEditorText(e, '');
}

async function type(e: HTMLElement, text: string): Promise<'ok' | 'paused' | 'failed'> {
  e.focus();
  await sleep(rand(300, 700));
  // Short pieces at a normal speed; a long text is entered in larger ones.
  const size = Math.max(6, Math.ceil(text.length / 70));
  const lines = text.split('\n');
  for (let l = 0; l < lines.length; l++) {
    let piece = '';
    for (const w of lines[l].split(/(?<=\s)/)) {
      piece += w;
      if (piece.length < size) continue;
      if (await paused()) { clear(e); return 'paused'; }
      document.execCommand('insertText', false, piece);
      piece = '';
      await sleep(rand(60, 220));
    }
    if (piece) document.execCommand('insertText', false, piece);
    if (l < lines.length - 1 && !document.execCommand('insertLineBreak')) document.execCommand('insertText', false, '\n');
  }
  await sleep(rand(400, 900));
  if (!same(textOf(e), text)) { clear(e); await sleep(200); setEditorText(e, text); await sleep(500); }
  if (same(textOf(e), text)) return 'ok';
  clear(e);
  return 'failed';
}

/** Opens the form and enters the text. Nothing is published. */
export async function fill(text: string): Promise<FillResult> {
  let f = form();
  if (!f && location.hostname !== 'business.facebook.com') {
    const open = await until(() => [...document.querySelectorAll<HTMLElement>('[role="button"], button')].find((b) => seen(b) && !b.closest('[role="dialog"]') && OPEN.test(label(b))), 15_000);
    if (!open) return { code: 'NO_FORM', audience: '' };
    click(open);
  }
  f = await until(form, 20_000);
  if (!f) return { code: 'NO_FORM', audience: '' };
  if (textOf(f.editor).trim()) return { code: 'DRAFT', audience: '' };
  const audience = label([...f.root.querySelectorAll('[role="button"][aria-label], button[aria-label]')].find((b) => /privacy|audience|sharing with|গোপনীয়তা|অডিয়েন্স/i.test(b.getAttribute('aria-label')!)) ?? document.createElement('i'));
  if (/only me|শুধু আমি/i.test(audience)) return { code: 'AUDIENCE', audience };
  const typed = await type(f.editor, text);
  if (typed !== 'ok') return { code: typed === 'paused' ? 'PAUSED' : 'TEXT', audience };
  const ready = await until(() => { const b = button(f!.root, POST) ?? button(f!.root, NEXT); return b && enabled(b) ? b : null; }, 10_000);
  if (!ready) { clear(f.editor); return { code: 'NO_BUTTON', audience }; }
  return { code: 'OK', audience };
}

/** Presses Post once and watches what Facebook says. */
export async function submit(text: string): Promise<SubmitCode> {
  const f = form();
  if (!f || !same(textOf(f.editor), text)) return 'NO_BUTTON';
  let b = button(f.root, POST);
  if (!b) {
    const next = button(f.root, NEXT);
    if (!next) return 'NO_BUTTON';
    click(next);
    b = (await until(() => { for (const d of [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].reverse()) { const x = button(d, POST); if (x && enabled(x)) return x; } return null; }, 10_000)) ?? undefined;
  }
  if (!b || !enabled(b)) return 'NO_BUTTON';
  // Only what Facebook says after the click counts: not the words of the post, nor what was there before.
  const flat = (s: string) => s.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const own = flat(text);
  const lines = () => [...document.querySelectorAll<HTMLElement>('[role="alert"], [role="status"], [role="dialog"], [role="alertdialog"], [aria-live]')].flatMap((e) => e.innerText.split('\n').map(flat)).filter((l) => l && !own.includes(l));
  const before = new Set(lines());
  const says = () => lines().filter((l) => !before.has(l)).map((l) => l.split(own).join(' ')).join('\n');
  click(b);
  const done = await until<SubmitCode>(() => {
    const t = says();
    if (/temporarily blocked|can.{0,6}t use this feature|going too fast/i.test(t)) return 'SLOW';
    if (/confirm your identity|security check|account (?:has been|is) (?:locked|restricted|suspended)/i.test(t)) return 'BLOCKED';
    if (/goes against our|removed your post|community standards/i.test(t)) return 'REMOVED';
    if (/submitted for approval|pending (?:approval|review)|waiting for (?:admin )?approval|অনুমোদনের (?:জন্য|অপেক্ষায়)/i.test(t)) return 'PENDING';
    if (/your post (?:is|has been|was) (?:published|shared|live)|post published|পোস্ট (?:প্রকাশিত|শেয়ার)/i.test(t)) return 'SENT';
    return form() ? null : 'SENT';
  }, 45_000);
  if (done === 'SENT') {
    // The approval note can appear a moment after the form closes.
    await sleep(2500);
    if (/submitted for approval|pending (?:approval|review)|অনুমোদনের (?:জন্য|অপেক্ষায়)/i.test(says())) return 'PENDING';
  }
  return done ?? 'UNKNOWN';
}
