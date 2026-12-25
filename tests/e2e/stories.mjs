// Made-up news used by the fake sites. `post` is what the fake AI writes about it.
export const STORIES = [
  { key: 'bus fare', cat: 'daily life', titles: ['Bus fare in Dhaka rises from 25 to 30 taka from Sunday', 'Dhaka bus fare increase starts Sunday, passengers angry at 30 taka', 'New bus fare: Dhaka passengers pay 30 taka, not 25'],
    post: 'Bus fare is now 30 taka instead of 25. For someone who rides twice a day, five more taka on each trip is not a small thing. The money leaves the same pocket that pays for rice and school books. How will this change your month?' },
  { key: 'cricket final', cat: 'sport', titles: ['Bangladesh win the cricket final against India by 5 wickets', 'Cricket final: Bangladesh beat India by 5 wickets', 'Joy across the country as Bangladesh win cricket final over India'],
    post: 'Say it slowly: Bangladesh are champions. Beating India by 5 wickets in a final is the kind of evening children remember when they are old. Somewhere tonight a small girl is asking for her first bat. Which moment of the match will stay with you the longest?' },
  { key: 'metro rail', cat: 'technology', titles: ['Metro rail will run until midnight from next month', 'Dhaka metro rail to run until midnight, authority says', 'Metro rail midnight service begins next month in Dhaka'],
    post: 'A train home at midnight sounds ordinary in many cities. In Dhaka it can mean a nurse finishing a late shift without fear, or a student who does not need to leave class early. From next month the metro keeps running until midnight. Who in your family needs this most?' },
  { key: 'onion price', cat: 'economy', titles: ['Onion price falls by half in Dhaka markets this week', 'Onion price down by half as new harvest reaches Dhaka', 'Relief for buyers: onion price falls by half in markets'],
    post: 'The kitchen feels lighter this week. New harvest has arrived and onion price has fallen by half in the markets. It is good news for families, yet farmers who waited all season may see it differently. What would be a fair price for both sides, in your view?' },
  { key: 'school holiday', cat: 'education', titles: ['School holiday extended by three days because of cold wave', 'Cold wave: school holiday extended three more days', 'Schools stay closed three more days as cold wave continues'],
    post: 'Three extra mornings under the blanket for students, and three extra days of planning for working parents. Schools stay closed because the cold wave has not moved. Children in thin sweaters needed this decision. How are you keeping the little ones warm at home?' },
  { key: 'internet speed', cat: 'technology', titles: ['Internet speed in Bangladesh climbs ten places in world ranking', 'Bangladesh climbs ten places in internet speed ranking', 'World ranking: internet speed in Bangladesh up ten places'],
    post: 'On paper our internet has climbed ten places in the world ranking. In real life the test is simpler: does the video call with your brother abroad still freeze in the middle of a sentence? Rankings are nice, but the living room decides. What does your connection feel like now?' },
];
/** Stories only the politics feed has. The second one appears during the test. */
export const POLITICS = [
  { key: 'parliament microphones', cat: 'politics', flags: ['politics'], titles: ['Parliament session starts two hours late because microphones failed'],
    funny: 'Parliament waited two hours because the microphones failed. For two whole hours nobody could interrupt anybody, and somehow the building was still standing. My family meeting needs the same technician every Friday. Who should we send the broken microphone to next?' },
  { key: 'ministry officers', cat: 'politics', flags: ['politics'], titles: ['Ministry tells all officers to reach the office by 9 in the morning'],
    funny: 'The ministry wants every officer at the desk by 9 in the morning. Somewhere an alarm clock just asked for a promotion and a day off. The tea stall outside is already planning a second branch. What time does your office really wake up?' },
];
const AGAIN = 'Two hours of silence, and the country did not notice until lunch. If quiet meetings save this much energy, my office volunteers to lose its microphones tomorrow morning. Even the tea stayed hot for once. Which meeting in your life deserves the same accident?';
const FUNNY = 'This news made my wallet, my umbrella and my neighbour laugh at the same time, which has never happened before. If life was a drama serial, this would be the episode where the music gets louder. Who in your family would play the main role?';
const GUESSES = [
  'The news is out and everybody is talking about it. I think next week half of the street will claim they knew it all along, and maybe 3 of 4 uncles will explain it at the tea stall. That is only my guess. What do you predict will happen first?',
  'Here comes a brave forecast from a person who cannot even predict lunch. Perhaps students will feel this change before their parents do, because they notice small things faster. It might be quiet for a month and then suddenly normal. How long would you give it?',
  'My guess for the coming days is simple: phones will ring, cousins will send voice messages, and somebody will open a small business around this. It could be a very good one. Which clever idea would you start with if you had to choose tonight?',
];
export const storyOf = (text) => { const low = text.toLowerCase(); return [...STORIES, ...POLITICS].find((s) => low.includes(s.key) || s.key.split(' ').every((w) => low.includes(w))); };

/** Answers like an AI would, from the words of the prompt. */
export function answer(prompt, mode = '') {
  if (mode === 'refuse') return { error: 'content policy' };
  if (prompt.startsWith('This is a connection test')) return 'OK';
  const j = (o) => '```json\n' + JSON.stringify(o, null, 1) + '\n```';
  if (prompt.startsWith('Name these')) return j({ topics: [...prompt.matchAll(/^(t_\w[\w-]*): (.+)$/gm)].map(([, id, t]) => ({ id, label: storyOf(t) ? `${storyOf(t).key[0].toUpperCase()}${storyOf(t).key.slice(1)} news` : t.slice(0, 40), category: storyOf(t)?.cat ?? 'other', flags: storyOf(t)?.flags ?? [], same_as: null })) });
  if (prompt.startsWith('You choose')) {
    const n = Number(prompt.match(/up to (\d+) different/)?.[1] ?? 1);
    const ids = [...prompt.matchAll(/^(t_[\w-]+) \| (.+)$/gm)].filter((m) => storyOf(m[2])).map((m) => m[1]);
    if (mode === 'wait') return j({ picks: [], wait_reason: 'Nothing new to say.' });
    return j({ picks: ids.slice(0, n).map((topic_id) => ({ topic_id, angle: 'question', emotion: 'hope', reason: 'Many people live this every day and can answer from experience.' })), wait_reason: '' });
  }
  if (prompt.startsWith('Write a Facebook post')) {
    const s = storyOf(prompt.match(/^Topic: (.+)$/m)?.[1] ?? '') ?? storyOf(prompt.slice(prompt.indexOf('<data>')));
    if (prompt.includes('Kind: a funny')) return j({ versions: [{ text: !s.funny ? FUNNY : prompt.includes(s.funny.slice(0, 40)) ? AGAIN : s.funny, calc: [] }], best: 1 });
    if (prompt.includes('Kind: a playful prediction')) return j({ versions: [{ text: GUESSES.find((g) => !prompt.includes(g.slice(0, 40))) ?? GUESSES[0], calc: [] }], best: 1 });
    if (mode === 'lie') return j({ versions: [{ text: `${s.post} It affects 987654 people.`, calc: [] }], best: 1 });
    return j({ versions: [{ text: s.post, calc: [] }, { text: `${s.post} Tell us.`, calc: [] }], best: 1 });
  }
  if (prompt.startsWith('Check a')) return j({ ok: true, problem: '' });
  return 'I do not understand.';
}
