// Replay and Figures in the study admin pair each trial row with its own behavior trace. Smishing rows carry the stored
// item number in item_index (their trial_index is the presentation order); other types' trial_index is the stored number.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { memStore } from './memstore.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import type, { CELLS } from '../../netlify/lib/lab/types/smishing.mjs';

const dom = new JSDOM('<!doctype html><div id="replay"></div><div id="figures"></div>', { runScripts: 'outside-only' }), { window } = dom, doc = window.document;
for (const f of ['replay', 'figures']) window.eval(readFileSync(new URL(`../../static/lab/engine/${f}.js`, import.meta.url), 'utf8'));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), json = x => JSON.parse(JSON.stringify(x));

// Two synthetic participants; every trace has one click whose x is the item it was recorded on.
const S = { store: memStore(), type, study: { id: 'smish', name: 'Smishing' } }, people = [];
for (let n = 0; n < 2; n++) {
  const { code } = await E.createTestParticipant(S, CELLS[0]);
  await E.consent(S, code, true);
  const plan = await E.startSession(S, code);
  for (const t of plan.trials) assert((await E.saveTrial(S, code, 1, t.index, { ...type.simulate(t, plan, () => 0.5),
    rawEvents: [{ t: 1, type: 'item_begin' }, { t: 2, type: 'click', x: 1000 + t.index, y: 5 }, { t: 9, type: 'item_end' }] })).ok);
  people.push({ code, stored: (await S.store.get(`plans/${code}/s1`)).trials, rows: json(await E.exportRows(S, 'trials', [code])), raw: json(await E.exportRaw(S, code)) });
}

// ---------- replay ----------
const optionsOf = (rows, raw) => { const box = doc.getElementById('replay'); window.LabReplay.open(box, { code: 'X', raw, rows, esc }); return [...box.querySelectorAll('#rp-trial option')].map(o => o.textContent); };
for (const p of people) {
  const names = optionsOf(p.rows, p.raw);
  assert.equal(names.length, 81);
  p.stored.forEach((t, i) => assert.equal(names[i], `Session 1, trial ${i}` + (t.kind === 'comp' ? '' : `: ${t.item.id}`), 'the trace is labeled with the message it was recorded on'));
}
// The row's own values are shown beside the trace, comprehension screens included.
{ const p = people[0], marked = p.rows.map(r => ({ ...r, trace_version: `row-${r.item_index}` })); optionsOf(marked, p.raw);
  const sel = doc.querySelector('#rp-trial');
  for (const i of [0, 4, 40, 75, 76, 80]) { sel.value = String(i); sel.dispatchEvent(new window.Event('change')); assert.match(doc.querySelector('#rp-stats').textContent, new RegExp(`row-${i}(\\D|$)`), `trace ${i} is shown with row ${i}`); } }
assert.deepEqual(optionsOf([{ session: 1, trial_index: 1, item_id: 'b' }, { session: 1, trial_index: 0, item_id: 'a' }], [0, 1].map(index => ({ session: 1, index, events: [] }))),
  ['Session 1, trial 0: a', 'Session 1, trial 1: b'], 'types without item_index still pair on trial_index');
for (const item_index of ['', null, undefined])   // a blank item number is a missing one; 0 is a number
  assert.deepEqual(optionsOf([{ session: 1, trial_index: 1, item_index, item_id: 'b' }, { session: 1, trial_index: 5, item_index: 0, item_id: 'a' }], [0, 1].map(index => ({ session: 1, index, events: [] }))),
    ['Session 1, trial 0: a', 'Session 1, trial 1: b'], `item_index ${item_index} falls back to trial_index`);
console.log('replay: every smishing trace is shown with its own row; other types unchanged');

// ---------- figures ----------
const sec = doc.getElementById('figures'), errors = [], $ = id => sec.querySelector('#' + id); let used = [];
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail(`timed out: ${what} ${errors.join('; ')}`); };
const load = async group => { window.LabFigures.mountTab(sec, { esc, studyId: 'smish', day: () => 'day', saveFile() {}, err: m => { if (m) errors.push(m); },
  prepare: rec => { used.push(rec); return window.LabReplay.prepare(rec); },
  getJSON: async u => (u === 'codes' ? group.map(p => ({ code: p.code, test: false })) : json(group.find(p => u.endsWith(p.code)).raw)),
  rowsFor: async codes => group.filter(p => codes.includes(p.code)).flatMap(p => p.rows) });
  $('fg-load').click(); await until(() => !$('fg-load').disabled, 'load'); return [...$('fg-item').options].map(o => o.value); };
// The click x of every trace a side-by-side figure of one item reads, by participant.
const figure = async (item, group) => {
  used = []; $('fg-item').value = item; assert.equal($('fg-item').value, item, `${item} is offered`); $('fg-item').dispatchEvent(new window.Event('change'));
  for (const p of group) { const b = sec.querySelector(`[data-code="${p.code}"]`); if (!b.checked) b.click(); }
  $('fg-make').click(); await until(() => !$('fg-make').disabled, 'figure');
  return used.map(r => r.events.find(e => e.type === 'click').x - 1000);
};
const items = await load(people), shared = people[0].stored.slice(4, 76).map(t => t.item.id).filter(id => people[1].stored.some(t => t.item && t.item.id === id && !t.practice));
assert(shared.length, 'both saw some of the same messages'); assert(shared.every(id => items.includes(id)), 'items are listed by message');
// A message the two saw at different points, so a presentation position could not stand in for it.
const at = (p, id) => p.stored.findIndex(t => t.kind !== 'comp' && t.item.id === id), id = shared.find(x => at(people[0], x) !== at(people[1], x));
assert.deepEqual(await figure(id, people), people.map(p => at(p, id)), 'each trail comes from the trial that showed the message');
const practice = people[0].stored[0].item.id; assert.equal(people[0].stored[0].practice, true);
assert.deepEqual(await figure(practice, people), people.map(p => at(p, practice)), 'practice messages too');
for (const i of [76, 80]) assert.deepEqual(await figure(`Session 1, trial ${i}`, people), [i, i], 'comprehension screens are separate items with their own traces');
// Another type: trial_index is the stored number, and item_index is absent or blank.
const other = ['O1', 'O2'].map((code, n) => ({ code, rows: [0, 1, 2].map(i => ({ code, session: 1, trial_index: i, condition: 'c', item_id: 'q' + (i + n) % 3, ...(n && { item_index: '' }) })),
  raw: [0, 1, 2].map(index => ({ session: 1, index, events: [{ t: 1, type: 'item_begin' }, { t: 2, type: 'click', x: 1000 + index, y: 5 }] })) }));
assert.deepEqual(await load(other), ['q0', 'q1', 'q2']);
assert.deepEqual(await figure('q0', other), [0, 2], 'other types still pair on trial_index, 0 included');
console.log('figures: smishing items are messages, and each trail comes from the right trial, practice and comprehension included; other types unchanged');
window.close();
