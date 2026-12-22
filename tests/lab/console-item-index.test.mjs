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
console.log('replay: every smishing trace is shown with its own row; other types unchanged');

// ---------- figures ----------
const sec = doc.getElementById('figures'), used = [], errors = [], $ = id => sec.querySelector('#' + id);
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail(`timed out: ${what} ${errors.join('; ')}`); };
window.LabFigures.mountTab(sec, { esc, studyId: 'smish', day: () => 'day', saveFile() {}, err: m => { if (m) errors.push(m); },
  prepare: rec => { used.push(rec); return window.LabReplay.prepare(rec); },
  getJSON: async u => (u === 'codes' ? people.map(p => ({ code: p.code, test: false })) : json(people.find(p => u.endsWith(p.code)).raw)),
  rowsFor: async codes => people.filter(p => codes.includes(p.code)).flatMap(p => p.rows) });
$('fg-load').click(); await until(() => !$('fg-load').disabled, 'load');
const items = [...$('fg-item').options].map(o => o.value), shared = people[0].stored.slice(4, 76).map(t => t.item.id).filter(id => people[1].stored.some(t => t.item && t.item.id === id && !t.practice));
assert(shared.length, 'both saw some of the same messages'); assert(shared.every(id => items.includes(id)), 'items are listed by message');
// A message the two saw at different points, so a presentation position could not stand in for it.
const at = (p, id) => p.stored.findIndex(t => t.kind !== 'comp' && t.item.id === id), id = shared.find(x => at(people[0], x) !== at(people[1], x));
$('fg-item').value = id; $('fg-item').dispatchEvent(new window.Event('change'));
for (const p of people) { const b = sec.querySelector(`[data-code="${p.code}"]`); if (!b.checked) b.click(); }
$('fg-make').click(); await until(() => used.length >= 2, 'traces read');
assert.deepEqual(used.map(r => r.events.find(e => e.type === 'click').x - 1000), people.map(p => at(p, id)), 'each trail comes from the trial that showed the message');
console.log('figures: smishing items are messages, and each trail comes from the right trial');
window.close();
