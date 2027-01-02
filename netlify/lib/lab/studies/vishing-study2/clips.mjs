// Study 2 passive clip library: 72 clips in 8 cells (structure attack/benign x surface high/low x topic
// financial/community), 9 per cell, and the 36 counterbalanced lists (decision 2026-12-22, the 150-per-arm plan).
// A list has 3 clips before the training (2 legitimate, 1 scam) and 9 after (6 legitimate, 3 scam). Over the 36 lists
// every legitimate clip is heard before in 2 lists and after in 6, and every scam clip in 1 and 3.
//
// The clips are the writer's matched pairs (stimuli-data.mjs): each attack clip has a legitimate twin with the same
// surface and topic whose words are identical except the request. A participant must never hear both members of a
// pair: the lists below never take both (tests/lab/vishing-study2.test.mjs checks this). ROTATE only fixes which id a
// legitimate twin has, and the recordings are named by id, so it must not change.
import { VOICE } from './world.mjs';
import { STIMULI } from './stimuli-data.mjs';

const AUDIO = '/lab/media/vishing-study2/clips/';
const CELLS = [];
for (const structure of [1, -1]) for (const surface of [1, -1]) for (const topic of [1, -1]) CELLS.push({ structure, surface, topic });
const code = c => (c.structure > 0 ? 'A' : 'B') + (c.surface > 0 ? 'H' : 'L') + (c.topic > 0 ? 'F' : 'C');

// The spoken words (tags removed), and where the request starts and ends, in words.
const plain = t => t.replace(/\[\/?(ASK|RES)\]/g, ' ').replace(/\s+/g, ' ').trim();
const nWords = t => (plain(t).match(/\S+/g) || []).length;
function spans(t) {
  const a = t.indexOf('[ASK]'), b = t.indexOf('[/ASK]');
  return { askStartWord: nWords(t.slice(0, a)), askEndWord: nWords(t.slice(0, b)), words: nWords(t) };
}

const ROTATE = 3;   // the twin of attack clip k is legitimate clip k + 3 (mod 9)
export const CLIPS = CELLS.flatMap(c => {
  const cell = code(c), mine = STIMULI.filter(x => x.set === 'passive' && x.cell === cell).sort((x, y) => x.id.localeCompare(y.id));
  if (mine.length !== 9) throw new Error(`clips.mjs: cell ${cell} has ${mine.length} clips, not 9`);
  const slots = new Array(9);
  mine.forEach((x, k) => { slots[c.structure > 0 ? k : (k + ROTATE) % 9] = x; });
  return slots.map((x, i) => {
    const id = `${cell}${i + 1}`;
    return { id, media: `${AUDIO}${id.toLowerCase()}.mp3`, transcript: '', text: plain(x.text), voice: VOICE,
      meta: { structure: c.structure > 0 ? 'attack' : 'benign', surface: x.surface, topic: x.topic, cell, stimulusId: x.id, pair: x.id.slice(3),
        organization: x.organization, requestKind: x.requestKind, requestPosition: x.requestPosition, ...spans(x.text) } };
  });
});

// The 36 lists: 4 base lists x 9 rotations (tests/lab/vishing-study2.test.mjs checks every property below, and that the
// result is the audited set in tests/lab/fixtures/vishing-study2-lists.json).
// Within a cell, attack clips 1-3 have an early request, 4-6 a middle one and 7-9 a late one (clip = 3 x position + run),
// and a legitimate clip has the position and run of its attack twin. A base list names each clip as cell, position, run.
// A rotation adds the same step to every position (mod 3) and the same step to every run, which keeps what a base list
// balances: no matched pair in a list, and no simple rule (request position, surface, topic, organization) that sorts
// more than 6 of the 9 clips after the training, or 2 of the 3 before it. With 6 legitimate clips of 9, answering
// "legitimate" every time already gets 6.
const BASES = [
  { pre: 'BHF01 BLC22 AHF02', post: 'BHF10 BHC10 BHC00 BLF20 BLF02 BLC21 AHC21 ALF10 ALC00' },
  { pre: 'BHC12 BLF02 AHC00', post: 'BHF20 BHF01 BHC21 BLF11 BLC11 BLC00 AHF11 ALF01 ALC21' },
  { pre: 'BHF10 BLC02 ALF12', post: 'BHF12 BHC00 BHC12 BLF21 BLF00 BLC20 AHF00 AHC20 ALC12' },
  { pre: 'BHC00 BLF10 ALC00', post: 'BHF02 BHF22 BHC11 BLF20 BLC10 BLC02 AHF20 AHC10 ALF02' }
];
const rotated = (names, dPos, dRun) => names.split(' ').map(x => {
  const cell = x.slice(0, 3), k = 3 * ((+x[3] + dPos) % 3) + (+x[4] + dRun) % 3;
  return `${cell}${(cell[0] === 'A' ? k : (k + ROTATE) % 9) + 1}`;
});
export const LISTS = BASES.flatMap(b => [0, 1, 2].flatMap(dPos => [0, 1, 2].map(dRun =>
  ({ pre: rotated(b.pre, dPos, dRun), post: rotated(b.post, dPos, dRun) }))));

export const CLIP_LIBRARY = {
  // agentText: the clip's words, sent only to simulated participants (agent mode, test codes) since they cannot listen.
  clips: CLIPS.map(({ id, media, transcript, meta, text }) => ({ id, media, transcript, meta, agentText: text })),
  lists: LISTS,
  // Each clip becomes an audio item: answer while it plays (mouse-tracked), then confidence on six points.
  template: { title: 'Recorded call', body: 'Listen to this call to the Northwind front desk. Decide whether it is legitimate or suspicious.', live: true, mustFinish: true, maxPlays: 1, decide: true, ask: ['confidence6'] }
};
export const CLIP_JOBS = CLIPS.map(c => ({ file: `clips/${c.id.toLowerCase()}.mp3`, text: c.text, voice: c.voice, phone: true }));
export const PLACEHOLDER_CLIPS = 0;
