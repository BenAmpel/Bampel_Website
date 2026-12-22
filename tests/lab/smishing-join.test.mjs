// Smishing exports: the self-test passes for this study type, and the trials CSV joins to the raw events CSV on the stored
// item number (trials item_index = events trial_index). The trials file's own trial_index is the presentation order.
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import { runSelfTest } from '../../netlify/lib/lab/selftest.mjs';
import { buildCodebook } from '../../netlify/lib/lab/codebook.mjs';
import { wideRows } from '../../netlify/lib/lab/wide.mjs';
import type, { CELLS } from '../../netlify/lib/lab/types/smishing.mjs';

const S = { store: memStore(), type, study: { id: 'smish', name: 'Smishing' } };

// ---------- the self-test ----------
let r = await runSelfTest(S, { condition: CELLS[0] });
while (!r.done) r = await runSelfTest(S, { code: r.code });
assert.deepEqual(r.checks.filter(c => !c.pass).map(c => c.what), [], 'smishing self-test: no failed checks');
assert.equal(r.failed, 0);
for (const what of ['Every item row matches what was submitted', 'Raw events stored separately, not in the research records']) assert(r.checks.some(c => c.pass && c.what === what), what);
// The matching check can still fail: a row that does not hold what was submitted is reported.
{ const real = type.trialRow;
  const broken = { ...type, trialRow: x => { const row = real.call(type, x); return x.index === 10 ? { ...row, suspicion_prob: 'wrong' } : row; } };
  const SB = { ...S, store: memStore(), type: broken };
  let b = await runSelfTest(SB, { condition: CELLS[0] });
  while (!b.done) b = await runSelfTest(SB, { code: b.code });
  assert(b.checks.some(c => !c.pass && /s1i11: suspicion/.test(c.what)), 'a wrong row is caught, and named'); }
console.log(`self-test: ${r.passed} checks passed, 0 failed; a wrong row is still caught`);

// ---------- joining trials to events ----------
const p = await E.createTestParticipant(S, CELLS[0]);
await E.consent(S, p.code, true);
const plan = await E.startSession(S, p.code);
for (const t of plan.trials) {   // each log says which item it belongs to
  const data = type.simulate(t, plan, () => 0.5);
  assert((await E.saveTrial(S, p.code, 1, t.index, { ...data, rawEvents: [{ t: 1, type: 'click', x: 1000 + t.index, y: 5 }] })).ok, `item ${t.index} saved`);
}
const trials = await E.exportRows(S, 'trials', [p.code]), events = await E.rawEventRows(S, p.code), stored = (await S.store.get(`plans/${p.code}/s1`)).trials;
assert.equal(trials.length, 81); assert.equal(events.length, 81);
const join = key => trials.map(t => ({ t, e: events.filter(e => e.code === t.code && e.session === t.session && e.trial_index === t[key]) }));
for (const { t, e } of join('item_index')) {
  assert.equal(e.length, 1, `item ${t.item_index}: one log`);
  const item = stored[e[0].x - 1000];   // the item the log was recorded on, from the plan
  assert.equal(t.condition, item.cond); assert.equal(t.is_practice, item.practice ? 1 : 0);
  assert.equal(t.row_kind, item.kind === 'comp' ? 'comprehension' : 'message');
  if (t.row_kind === 'message') assert.equal(t.stimulus_id, item.item.id, 'the log belongs to this message');
}
assert.equal(new Set(trials.map(t => t.item_index)).size, 81, 'item_index is filled and unique, practice and comprehension rows included');
// trial_index keeps its meaning (1-72 in presentation order, main messages only), and is not a key into the events.
const main = trials.filter(t => t.row_kind === 'message' && !t.is_practice);
assert.deepEqual(main.map(t => t.trial_index).sort((a, b) => a - b), Array.from({ length: 72 }, (_, i) => i + 1));
assert(main.every(t => t.trial_index === t.item_index - 3)); assert(trials.filter(t => !main.includes(t)).every(t => t.trial_index === ''));
assert(join('trial_index').filter(({ t }) => main.includes(t)).every(({ t, e }) => e[0].x - 1000 !== t.item_index), 'joining on trial_index pairs the wrong rows');
// The wide file names its columns by item already, so it does not repeat the number.
assert(!Object.keys(wideRows(S, await E.exportRecords(S, [p.code]))[0]).some(k => /item_index/.test(k)));
console.log('join: item_index pairs all 81 rows with their own log; trial_index unchanged');

// condition is the trial's warning; assigned_condition is the participant's cell, which the surveys and wide files call condition.
assert(trials.every(t => t.assigned_condition === CELLS[0]), 'every row, comprehension included, names the assigned cell');
assert.equal(new Set(main.map(t => t.condition)).size, 6, 'condition still varies within the participant');
{ const [w] = wideRows(S, await E.exportRecords(S, [p.code]));
  assert.equal(w.condition, CELLS[0]); assert(Object.keys(w).some(k => /_condition$/.test(k)), 'the wide file keeps each trial\'s warning condition');
  assert(!Object.keys(w).some(k => /assigned_condition/.test(k)), 'and does not repeat the cell on every trial'); }
console.log('condition: the warning per trial, and the assigned cell in its own column');

// ---------- codebook ----------
const full = buildCodebook(S, await C.getContent(S.store, type)), book = full.filter(x => x.file === 'trials');
for (const col of ['trial_index', 'item_index', 'condition', 'assigned_condition']) assert.equal(book.filter(x => x.column === col).length, 1, `${col} is defined once`);
assert.match(book.find(x => x.column === 'trial_index').label, /1-72/); assert.match(book.find(x => x.column === 'item_index').label, /raw events/i);
assert.equal(book.find(x => x.column === 'condition').values, 'C1; C2; C3; C4; C5; C5p');
for (const x of [book.find(x => x.column === 'assigned_condition'), full.find(x => x.file === 'surveys' && x.column === 'condition'), full.find(x => x.file === 'wide' && x.column === 'condition')]) assert.equal(x.values, CELLS.join('; '), `${x.file} ${x.column} lists the cells`);
console.log('codebook: each column defined once, with its own values');
