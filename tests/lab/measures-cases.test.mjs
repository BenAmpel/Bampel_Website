// Seven behavior measures (changes of mind, order of evidence, attention, typing, reading, mouse path, outside help)
// against values computed independently in Python, R and Julia from the same made-up cases (measures-cases.mjs).
// If a definition changes on purpose, recompute the expected values in the three tools; do not copy them from here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as M from '../../netlify/lib/lab/measures.mjs';
import { CASES } from './measures-cases.mjs';

const EXPECTED = JSON.parse(readFileSync(new URL('./fixtures/measures-cases-expected.json', import.meta.url), 'utf8'));
assert.equal(createHash('sha256').update(CASES).digest('hex'), EXPECTED.sha256, 'the cases are the ones the three tools read');

const CAPTURED = ['typing', 'reading', 'mouse', 'outsideHelp'];
const on = Object.fromEntries(['answerChanges', 'evidenceOrder', 'attention', ...CAPTURED].map(k => [k, true]));
const { trials, surveys, persons } = JSON.parse(CASES), got = new Map();
// What the browser sent is summarized first (capture), stored as JSON, and only then read for the export.
const stored = m => (m ? { m: JSON.parse(JSON.stringify(m)) } : {});
for (const t of trials) got.set(t.id, M.trialMeasures(t.type, { alert: { truth: t.truth, panels: t.panels }, ai: t.ai,
  data: { answerLog: t.answerLog, initial: t.initial, final: t.final, evidence: { opens: t.opens }, aiShownAtMs: t.aiShownAtMs, ...stored(M.captureTrial(CAPTURED, { rawEvents: t.events, reading: t.reading })) } },
{ measures: { on }, questions: t.questions }));
for (const s of surveys) got.set(s.id, M.surveyMeasures('quiz', { kind: 'post', data: s.answers, ...(s.shown ? { shown: { questions: s.shown } } : {}), ...stored(M.captureSurvey(['attention'], s.pages)) },
  { measures: { on }, survey: { post: s.items } }));
for (const w of persons) got.set(w.id, M.participantMeasures('quiz', w.items.map(x => ({ practice: x.practice, data: { traces: { durationMs: x.durationMs } } })),
  { measures: { on, ...(w.thresholdMs ? { minAnswerMs: w.thresholdMs } : {}) } }));

assert.deepEqual([...got.keys()].sort(), Object.keys(EXPECTED.cases).sort(), 'every case has expected values');
const wrong = [];
let n = 0;
for (const [id, [set, ...values]] of Object.entries(EXPECTED.cases)) {
  const columns = EXPECTED.columns[set], row = got.get(id);
  assert.deepEqual(Object.keys(row).sort(), columns, `${id}: columns`);
  assert.equal(values.length, columns.length, `${id}: one expected value per column`);
  columns.forEach((c, i) => {
    n++;
    const want = values[i] ?? '';   // null = blank
    // Two expected values: the exact result is a half, so float noise decides which way it rounds.
    if (Array.isArray(want) ? !want.includes(row[c]) : row[c] !== want) wrong.push(`${id} ${c}: lab ${JSON.stringify(row[c])}, three tools ${JSON.stringify(want)}`);
  });
}
assert.equal(wrong.length, 0, `${wrong.length} of ${n} values differ:\n${wrong.slice(0, 20).join('\n')}`);
console.log(`ok: ${n} values match Python, R and Julia`);
