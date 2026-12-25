import { ANGLES, EMOTIONS, SENSITIVE, type PostKind, type SensitiveRule, type Style } from '@/lib/types';
import { Box, Chips, Field, More, Words } from './kit';

export const LANGUAGES = ['Bangla', 'English', 'Hindi', 'Urdu', 'Arabic', 'Spanish', 'French', 'Indonesian', 'Portuguese', 'Turkish'];
const AREA = { politics: 'Politics', religion: 'Religion', crime: 'Crime', courts: 'Court cases', ethnic: 'Ethnic groups' };
const RULE: Record<SensitiveRule, string> = { post: 'Post', neutral: 'Neutral only', ask: 'Ask me first', skip: 'Never post' };

export function StyleForm({ v, onChange, basic, goal }: { v: Style; onChange: (p: Partial<Style>) => void; basic?: boolean; goal?: PostKind }) {
  return (
    <div className="grid gap-4">
      <Field label="Language of posts"><select className="input" value={LANGUAGES.includes(v.language) ? v.language : ''} onChange={(e) => onChange({ language: e.target.value })}>{!LANGUAGES.includes(v.language) && <option value="">{v.language}</option>}{LANGUAGES.map((l) => <option key={l}>{l}</option>)}</select></Field>
      {!goal && <Field label="Topics to prefer" help="Separate with commas. Empty means any strong topic."><Words value={v.topics} onSave={(topics) => onChange({ topics })} placeholder="economy, cricket, education" /></Field>}
      {!basic && <>
        <Field label="Voice" help="Describe how the posts should sound."><Box value={v.voice} onSave={(voice) => onChange({ voice })} /></Field>
        {goal !== 'funny' && <div><p className="mb-2 font-medium">Emotions it may use</p><Chips label="Emotions" options={EMOTIONS} value={v.emotions} onChange={(emotions) => emotions.length && onChange({ emotions })} /><p className="mt-1 text-xs text-mute">For deaths and disasters only sadness, empathy and concern are used.</p></div>}
        {(!goal || goal === 'normal') && <div><p className="mb-2 font-medium">Kinds of post</p><Chips label="Kinds of post" options={ANGLES} value={v.angles} onChange={(angles) => angles.length && onChange({ angles })} /></div>}
        <Field label="Never write about" help="Words or topics, separated by commas."><Words value={v.blocked} onSave={(blocked) => onChange({ blocked })} placeholder="gambling, a rival's name" /></Field>
        <More title="Advanced: length, emoji, sensitive topics">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Length</span><Box type="number" label="Fewest words" min={5} max={300} value={v.minWords} onSave={(x) => onChange({ minWords: Number(x), maxWords: Math.max(Number(x), v.maxWords) })} className="input-s w-20" /> to <Box type="number" label="Most words" min={10} max={500} value={v.maxWords} onSave={(x) => onChange({ maxWords: Number(x), minWords: Math.min(Number(x), v.minWords) })} className="input-s w-20" /> words</div>
          <div className="flex flex-wrap gap-6"><Field label="Most emoji"><Box type="number" min={0} max={10} value={v.emoji} onSave={(x) => onChange({ emoji: Number(x) })} className="input-s w-20" /></Field><Field label="Most hashtags"><Box type="number" min={0} max={10} value={v.hashtags} onSave={(x) => onChange({ hashtags: Number(x) })} className="input-s w-20" /></Field></div>
          <div><p className="mb-2 font-medium">Sensitive topics</p><div className="grid gap-2 sm:grid-cols-2">{SENSITIVE.map((a) => <label key={a} className="flex items-center justify-between gap-3">{AREA[a]}<select className="input-s" value={v.sensitive[a]} onChange={(e) => onChange({ sensitive: { ...v.sensitive, [a]: e.target.value as SensitiveRule } })}>{(Object.keys(RULE) as SensitiveRule[]).map((r) => <option key={r} value={r}>{RULE[r]}</option>)}</select></label>)}</div><p className="mt-2 text-xs text-mute">Suicide and harm to children are never used.</p></div>
        </More>
      </>}
    </div>
  );
}
