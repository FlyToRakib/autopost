import { ChevronRight, Check as Tick, Loader2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

export function Button({ kind = 'plain', icon: Icon, busy, children, className = '', disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain' | 'danger' | 'ghost'; icon?: LucideIcon; busy?: boolean }) {
  const look = {
    main: 'border-transparent bg-accent text-on-accent hover:opacity-90',
    plain: 'border-line bg-panel text-ink hover:bg-soft',
    danger: 'border-line bg-panel text-bad hover:bg-bad/10',
    ghost: 'border-transparent text-mute hover:bg-soft hover:text-ink',
  }[kind];
  return (
    <button type="button" disabled={disabled || busy} aria-busy={busy} className={`inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium transition-colors duration-150 disabled:opacity-55 ${look} ${className}`} {...rest}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : Icon && <Icon size={16} aria-hidden />}
      {children}
    </button>
  );
}
export function Field({ label, help, error, children }: { label: string; help?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {error ? <span role="alert" className="mt-1 block text-xs text-bad">{error}</span> : help && <span className="mt-1 block text-xs text-mute">{help}</span>}
    </label>
  );
}
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ${on ? 'bg-accent' : 'bg-mute/60'}`}>
      <span className={`absolute top-1 size-4 rounded-full bg-white transition-[left] duration-150 dark:bg-white ${on ? 'left-6' : 'left-1'}`} />
    </button>
  );
}
/** A setting with a switch on the right. */
export const SwitchRow = ({ title, help, on, onChange }: { title: string; help?: ReactNode; on: boolean; onChange: (v: boolean) => void }) => (
  <div className="flex items-start justify-between gap-4 py-2">
    <div><p className="font-medium">{title}</p>{help && <p className="text-xs text-mute">{help}</p>}</div>
    <Toggle on={on} onChange={onChange} label={title} />
  </div>
);
/** One choice out of a few, with an optional line of help on the right. */
export function Radios<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; help?: ReactNode; tag?: string }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className="grid gap-2">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${value === o.value ? 'border-accent bg-soft' : 'border-line hover:border-mute/60'}`}>
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="mt-0.5 size-4 accent-(--accent)" />
          <span className="min-w-0 flex-1"><span className="font-medium">{o.label}</span>{o.tag && <span className="ml-2 text-xs text-accent">{o.tag}</span>}{o.help && <span className="block text-xs text-mute">{o.help}</span>}</span>
        </label>
      ))}
    </fieldset>
  );
}
/** Any number of choices. */
export function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: readonly T[]; onChange: (v: T[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o) : [...value, o])} className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 text-xs capitalize ${on ? 'border-accent bg-soft font-medium text-ink' : 'border-line text-mute hover:text-ink'}`}>
            {on && <Tick size={14} aria-hidden />}{o}
          </button>
        );
      })}
    </div>
  );
}
/** A text or number box that saves when you leave it, not on every key. */
export function Box({ value, onSave, type = 'text', min, max, className = 'input', label, ...rest }: { value: string | number; onSave: (v: string) => void; type?: string; min?: number; max?: number; className?: string; label?: string; placeholder?: string; disabled?: boolean }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const save = () => {
    let next = v.trim();
    if (type === 'number') next = String(Math.min(max ?? 1e9, Math.max(min ?? 0, Math.round(Number(next) || 0))));
    if (type === 'time' && !next) next = String(value);
    setV(next);
    if (next !== String(value)) onSave(next);
  };
  return <input {...rest} aria-label={label} type={type} min={min} max={max} value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} className={className} />;
}
/** Words separated by commas. */
export const Words = ({ value, onSave, ...rest }: { value: string[]; onSave: (v: string[]) => void; placeholder?: string; label?: string }) => (
  <Box {...rest} value={value.join(', ')} onSave={(v) => onSave([...new Set(v.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean))])} />
);

const TONE = { good: 'bg-good/10 text-good', warn: 'bg-warn/10 text-warn', bad: 'bg-bad/10 text-bad', mute: 'bg-mute/10 text-mute', accent: 'bg-soft text-accent' };
export type Tone = keyof typeof TONE;
export const Badge = ({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) => (
  <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>{children}</span>
);
/** `flush`: rows inside reach the edges. */
export const Card = ({ title, action, children, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) => (
  <section className={`card ${flush ? 'pb-2 pt-5' : 'p-5'}`}>
    {(title || action) && <div className={`${flush ? 'px-5 ' : ''}mb-3 flex min-h-9 items-center justify-between gap-3`}><h2 className="text-lg font-semibold">{title}</h2>{action}</div>}
    {children}
  </section>
);
export const Page = ({ title, lead, action, children }: { title: string; lead: string; action?: ReactNode; children: ReactNode }) => (
  <>
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1><p className="text-mute">{lead}</p></div>
      {action}
    </div>
    <div className="grid grid-cols-1 gap-4">{children}</div>
  </>
);
export function More({ title = 'Advanced', children }: { title?: string; children: ReactNode }) {
  return (
    <details className="group mt-4 border-t border-line pt-3">
      <summary className="inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-mute hover:text-ink"><ChevronRight size={16} className="transition-transform duration-150 group-open:rotate-90" aria-hidden />{title}</summary>
      <div className="mt-3 grid gap-4">{children}</div>
    </details>
  );
}
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="px-6 py-10 text-center">
    <p className="font-medium">{title}</p>
    <div className="mx-auto mt-1 max-w-md text-mute">{children}</div>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
export const Loading = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="grid gap-3">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-mute/10" />)}</div>
);
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-bad">{children}</p> : null);
/** The sentence that says what a setting will do. */
export const Effect = ({ children }: { children: ReactNode }) => <p aria-live="polite" className="rounded-lg bg-bg px-3 py-2">{children}</p>;

export function Modal({ title, onClose, children, wide, unsaved }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; unsaved?: () => boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Chrome closes a dialog by force after repeated Escape presses, so the key is also handled here.
  const leave = () => { if (!unsaved?.() || confirm('Close without saving your changes?')) onClose(); };
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); leave(); } }} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); leave(); } }} onMouseDown={(e) => e.target === ref.current && leave()} className={`max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-line bg-panel p-0 text-ink ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={leave} className="-m-1.5 rounded-lg p-1.5 text-mute hover:bg-soft hover:text-ink"><X size={18} aria-hidden /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Confirm({ title, text, action, onYes, onClose }: { title: string; text: string; action: string; onYes: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-mute">{text}</p>
      <div className="mt-6 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button kind="danger" onClick={() => { onYes(); onClose(); }}>{action}</Button></div>
    </Modal>
  );
}

interface Toast { text: string; undo?: () => void; bad?: boolean }
let show: (t: Toast) => void = () => {};
export const toast = (text: string, undo?: () => void) => show({ text, undo });
export const complain = (e: unknown) => show({ text: e instanceof Error ? e.message : String(e), bad: true });
export function Toasts() {
  const [t, setT] = useState<Toast | null>(null);
  useEffect(() => { show = setT; }, []);
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => setT(null), t.bad ? 9000 : 5000);
    return () => clearTimeout(timer);
  }, [t]);
  return (
    <div role="status" className="fixed inset-x-4 bottom-5 z-50 flex justify-center">
      {t && <span className="flex max-w-xl items-center gap-3 rounded-lg bg-ink px-4 py-2.5 text-bg shadow-lg">{t.text}{t.undo && <button type="button" className="font-semibold underline" onClick={() => { t.undo!(); setT(null); }}>Undo</button>}</span>}
    </div>
  );
}
/** Runs a job from a button: shows it is busy and says what went wrong. */
export function useJob() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const go = async (name: string, job: () => Promise<unknown>, inline = false) => {
    setBusy(name);
    setError('');
    try { await job(); } catch (e) { if (inline) setError(e instanceof Error ? e.message : String(e)); else complain(e); } finally { setBusy(''); }
  };
  return { busy, error, go, setError };
}
export function useNow(ms = 10_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
