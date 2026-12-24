import type { z } from 'zod';

/** JSON objects in an answer: fenced blocks first, then balanced {...} spans, largest first. */
function candidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) out.push(m[1].trim());
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) { if (ch === '\\') i++; else if (ch === '"') inString = false; }
      else if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) { out.push(text.slice(start, i + 1)); break; }
    }
    if (out.length > 40) break;
  }
  return out.sort((a, b) => b.length - a.length);
}

export function parseJson<T>(text: string, schema: z.ZodType<T>): T | null {
  for (const c of candidates(text)) {
    // Chat pages can turn quotes into curly ones, and models leave a comma at the end.
    for (const v of [c, c.replace(/,\s*([}\]])/g, '$1'), c.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const r = schema.safeParse(JSON.parse(v));
        if (r.success) return r.data;
      } catch { /* Try the next one. */ }
    }
  }
  return null;
}
