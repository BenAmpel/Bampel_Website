// Optional behavior measures (netlify/lib/lab/measures.mjs): off by default with nothing in the exports, one consent
// line per measure, captured ones only for people who agreed, summaries with known answers, and statistics that
// match values computed independently in Python, R and Julia from the same made-up answers (EXPECTED below).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import * as M from '../../netlify/lib/lab/measures.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import { wideRows } from '../../netlify/lib/lab/wide.mjs';
import { buildCodebook, dropTraces } from '../../netlify/lib/lab/codebook.mjs';
import { launchChecklist } from '../../netlify/lib/lab/checklist.mjs';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import { memStore } from './memstore.mjs';
import { allowUnsealed } from './seal-helpers.mjs';

const on = (typeId, keys, more = {}) => ({ on: Object.fromEntries((keys || M.catalogFor(typeId).map(m => m.key)).map(k => [k, true])), consent: {}, ...more });
const mCols = rows => [...new Set(rows.flatMap(Object.keys))].filter(k => /(^|_)m_/.test(k));

// ---------- summaries of an event log ----------
{
  const key = (t, k, more) => ({ type: 'key_down', t, k, target: 'why', ...more }), inp = (t, len, inputType, target = 'why') => ({ type: 'input', t, len, inputType, target });
  const log = [{ type: 'item_begin', t: 1000 }, key(3000, 'char'), inp(3001, 1, 'insertText'), key(3200, 'char'), inp(3201, 2, 'insertText'), key(3210, 'char', { repeat: true }), key(3400, 'backspace'), inp(3401, 1, 'deleteContentBackward'),
    key(8400, 'space'), inp(8401, 2, 'insertText'), key(8500, 'tab'), key(8600, 'char', { target: 'other' })];
  assert.deepEqual(M.typingSummary(log), { keys: 4, bursts: 2, burstLen: 2, pauseMs: 5000, pauseTotalMs: 5000, deletionRate: 0.25, firstMs: 2000 }, 'held keys, Tab and keys outside text boxes do not count');
  assert.equal(M.typingSummary([{ type: 'item_begin', t: 0 }, key(5, 'char')]), null, 'no text box, no typing');
  assert.equal(M.typingSummary([key(5, 'char'), { type: 'input', t: 6, target: 'why', inputType: 'insertText' }]), null, 'a box marked no-capture sends no length and is left out');

  const help = M.helpSummary([{ type: 'item_begin', t: 0 }, { type: 'hidden', t: 1000 }, { type: 'window_blur', t: 1001 }, { type: 'visible', t: 4000 }, { type: 'window_focus', t: 4001 },
    { type: 'paste', t: 5000, len: 80, target: 'why' }, inp(5001, 80, 'insertFromPaste'), inp(30000, 130, 'insertReplacementText'), inp(30100, 131, 'insertText'), { type: 'window_blur', t: 40000 }, { type: 'scroll', t: 41000 }]);
  assert.deepEqual(help, { pastes: 1, pasteChars: 80, insertedChars: 50, awayN: 2, awayMs: 4001, insertAfterAway: 1 }, 'hidden and blurred together are one absence; a paste is not counted twice');
  assert.equal(M.helpSummary([]), null, 'no log is blank, not zero');
  assert.equal(M.helpSummary([{ type: 'item_begin', t: 0 }, inp(10, 300, 'insertText')]).insertedChars, 0, 'a restored draft is not an insertion');

  const mv = (t, x, y, pt = 'mouse') => ({ type: 'move', t, x, y, pt }), path = [{ type: 'item_begin', t: 0 }, mv(100, 0, 0), mv(200, 50, 50), mv(300, 100, 0), { type: 'down', t: 400, x: 200, y: 0, pt: 'mouse' }, { type: 'answer', t: 410, field: 'q', value: 'a' }];
  const mouse = M.mouseSummary(path);
  assert.equal(Math.abs(mouse.mad), 0.25, 'largest distance 50 over a 200 px line');
  assert.equal(mouse.flips, 0);
  assert.equal(M.mouseSummary(path.map(e => (e.pt ? { ...e, pt: 'touch' } : e))), null, 'touch has no path');
  assert.equal(M.mouseSummary(path.map(e => (e.type === 'answer' ? { ...e, t: 5000 } : e))), null, 'answered later with the keyboard');

  assert.equal(M.captureTrial([], { rawEvents: log, reading: [1] }), null);
  assert.deepEqual(M.captureTrial(['reading'], { rawEvents: log, reading: [10.4, 20] }), { v: 1, reading: [10, 20] });
  for (const bad of [['x'], [-1], [NaN], [1e12], 'text', Array(201).fill(1)]) assert.equal(M.captureTrial(['reading'], { reading: bad }), null, 'a bad list is dropped');
  for (const bad of [null, 5, [null, 1, 'x', {}, { type: 5, t: 1 }, { type: 'input', t: 'x' }]]) assert.doesNotThrow(() => M.captureTrial(['typing', 'mouse', 'outsideHelp'], { rawEvents: bad }));
  assert(!JSON.stringify(M.captureTrial(['typing', 'mouse', 'outsideHelp'], { rawEvents: [...log, ...path] })).includes('why'), 'numbers only');
  assert.equal(M.longstring(['3', '3', '4', '4', '4', '1']), 3);
}

// ---------- statistics, against Python, R and Julia ----------
// A fixed pseudo-random sequence, so all four implementations read the same answers.
const EXPECTED = JSON.parse(readFileSync(new URL('./fixtures/measures-expected.json', import.meta.url), 'utf8'));
{
  let seed = 20261221; const u = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const flanker = [], alerts = [], texts = [];
  for (let i = 0; i < 160; i++) { const timedOut = u() < 0.03, ok = u() < 0.8, rt = Math.round((320 + 500 * u() ** 3 + (u() < 0.03 ? 1500 : 0)) * 10) / 10; flanker.push({ session: 1 + (i >= 80), index: i % 80, paradigm: 'flanker', stim: { practice: false, target: 'left' }, data: { timedOut, response: timedOut ? null : ok ? 'left' : 'right', rtMs: rt } }); }
  for (let i = 0; i < 40; i++) { const truth = i % 2 ? 'malicious' : 'benign', right = u() < 0.7; alerts.push({ session: 1, index: i, alert: { truth, panels: [] }, data: { final: { judgment: right ? truth : truth === 'benign' ? 'malicious' : 'benign', confidence: Math.round(50 + 50 * u()), rtMs: Math.round(4000 + 9000 * u()) } } }); }
  for (let i = 0; i < 36; i++) { const bad = i % 3 === 0; texts.push({ session: 1, index: i, trueLabel: bad ? 'smishing' : 'legit', data: { events: [{ e: (u() < 0.75) === bad ? 'ignore' : 'link_tap', ms: Math.round(1500 + 4000 * u()) }], probe: Math.round(100 * u()) } }); }
  if (process.env.MEASURES_FIXTURE) {   // the input the three replications read
    const rows = [['set', 'session', 'index', 'rt', 'answered', 'ok', 'threat', 'said', 'prob']];
    for (const r of flanker) rows.push(['flanker', r.session, r.index, r.data.rtMs, Number(!r.data.timedOut), Number(r.data.response === 'left'), 0, 0, 0]);
    for (const r of alerts) rows.push(['alerts', 1, r.index, r.data.final.rtMs, 1, Number(r.data.final.judgment === r.alert.truth), Number(r.alert.truth === 'malicious'), Number(r.data.final.judgment === 'malicious'), r.data.final.confidence / 100]);
    for (const r of texts) { const e = r.data.events[0], t = r.trueLabel === 'smishing'; rows.push(['texts', 1, r.index, e.ms, 1, Number((e.e === 'ignore') === t), Number(t), Number(e.e === 'ignore'), r.data.probe / 100]); }
    writeFileSync(process.env.MEASURES_FIXTURE, rows.map(r => r.join(',')).join('\n') + '\n');
  }
  const got = { flanker: M.participantMeasures('reaction', flanker, { measures: on('reaction', ['variability', 'driftDiffusion']) }), alerts: M.participantMeasures('alert-triage', alerts, { measures: on('alert-triage', ['signalDetection', 'variability']) }), texts: M.participantMeasures('smishing', texts, { measures: on('smishing', ['signalDetection', 'variability']) }) };
  if (process.env.MEASURES_FIXTURE) writeFileSync(process.env.MEASURES_FIXTURE.replace(/csv$/, 'js.json'), JSON.stringify(got));
  for (const [set, want] of Object.entries(EXPECTED)) for (const [k, v] of Object.entries(want)) {
    const tol = Number.isInteger(v) ? 0 : /^m_rt_(mean|sd)$|slowing/.test(k) ? 0.0051 : 1e-6;
    assert(typeof got[set][k] === 'number' && Math.abs(got[set][k] - v) <= tol, `${set} ${k}: ${got[set][k]} should be ${v}`);
  }
  assert.equal(Object.values(EXPECTED).reduce((n, x) => n + Object.keys(x).length, 0), 40, 'every statistic is compared');
  assert.deepEqual(M.sdt(4, 0, 0, 9), {}, 'too few threats: blank');
  assert.deepEqual(M.variabilityOf([{ s: 1, i: 0, rt: 500, ok: true }]), { m_rt_n: 1 });
  assert.equal(M.ez(1, 0.1, 0.5), null); assert.equal(M.ez(0.5, 0.1, 0.5), null);
  const few = M.participantMeasures('reaction', flanker.slice(0, 12), { measures: on('reaction', ['driftDiffusion']) });
  assert.equal(few.m_ez_v, '', 'too few trials: blank');
}

// ---------- through the engine ----------
const type = TYPES['alert-triage'], NOW = Date.now();
async function setup(measures) {
  const store = memStore(), S = { store, type, study: { id: 'ms', name: 'M', type: type.id, codePrefix: 'MS' } };
  await allowUnsealed(store);
  const c = C.normalize(C.defaultContent(type), type); c.consent.approved = true; if (measures) c.measures = measures;
  const saved = await C.saveContent(store, type, c, 'Tester', 0, NOW); assert(!saved.error && !saved.errors, JSON.stringify(saved));
  return { store, S };
}
let made = 0;
async function person(S, shown, now = NOW) {
  const [p] = (await E.createParticipants(S, 1, { label: `m${++made}` }, now)).created;
  await E.consent(S, p.code, true, now, shown ? { measures: shown } : {});
  return p.code;
}
const raw = [{ type: 'item_begin', t: 0 }, { type: 'hidden', t: 100 }, { type: 'visible', t: 600 }, { type: 'paste', t: 700, len: 30, target: 'x' }];
async function oneTrial(S, code) {
  const plan = await E.startSession(S, code, NOW); assert(plan.trials, JSON.stringify(plan).slice(0, 200));
  const t = plan.trials[0], r = await E.saveTrial(S, code, 1, t.index, { ...type.simulate?.(t, plan, () => 0.5), final: { judgment: 'benign', confidence: 80, rtMs: 5000 }, rtMs: 5000, answerLog: [], rawEvents: raw, reading: [1200, 0] }, NOW);
  return { plan, r };
}
const exported = async (S, store) => ({ trials: await E.exportRows(S, 'trials'), surveys: await E.exportRows(S, 'surveys'), wide: wideRows(S, await E.exportRecords(S), await C.getContent(store, S.type)) });

// Off: no setting, no line, no column, even for a browser that sends something anyway.
{
  const { store, S } = await setup(null), c = await C.getContent(store, type);
  assert.equal(c.measures, undefined); assert.equal(C.publicContent(c, type, S.study).measures, undefined);
  const code = await person(S, ['typing', 'reading', 'outsideHelp']), { plan } = await oneTrial(S, code);
  assert.equal(plan.measures, undefined);
  for (const [k, x] of store.m) if (/^(data|raw|consent|participants?)\//.test(k)) assert(!x.v?.data?.m && !x.v?.measures, k);
  assert.deepEqual(mCols(Object.values(await exported(S, store)).flat()), []);
  assert(!buildCodebook(S, c).some(r => /(^|_)m_/.test(r.column)));
  const allOff = C.normalize({ ...structuredClone(c), measures: { on: { typing: false }, consent: {} } }, type);
  assert.equal(allOff.measures, undefined, 'every switch off is the same as never set');
}
// On: agreed people are measured, others are blank, export-time measures cover everyone.
{
  const { store, S } = await setup(on(type.id)), c = await C.getContent(store, type), pub = C.publicContent(c, type, S.study).measures;
  assert.deepEqual(pub.map(m => m.key), M.catalogFor(type.id).map(m => m.key)); assert(pub.every(m => m.line.length > 20), 'a line for each');
  const yes = await person(S, pub.map(m => m.key)), no = await person(S, null), some = await person(S, ['reading', 'nonsense']);
  const a = await oneTrial(S, yes), b = await oneTrial(S, no), d = await oneTrial(S, some);
  assert(a.plan.measures.includes('reading') && a.plan.measures.includes('attention')); assert.equal(b.plan.measures, undefined); assert.deepEqual(d.plan.measures, ['reading']);
  assert.deepEqual((await store.get(`consent/${some}`)).measures, ['reading']);
  assert.equal((await store.get(`consent/${no}`)).measures, undefined);
  const rows = (await exported(S, store)).trials, of = code => rows.find(r => r.code === code);
  assert.equal(of(yes).m_read, '1200|0'); assert.equal(of(yes).m_help_pastes, 1); assert.equal(of(yes).m_help_away_ms, 500);
  assert.equal(of(no).m_read, ''); assert.equal(of(no).m_help_pastes, '', 'not agreed: blank, not 0'); assert.equal(of(no).m_answer_changes, 0, 'worked out at export for everyone');
  assert.equal(of(some).m_read_ms, 1200); assert.equal(of(some).m_help_pastes, '');
  const book = buildCodebook(S, c), cols = new Set(book.map(r => r.column));
  for (const k of [...mCols(rows), ...mCols((await exported(S, store)).wide).filter(k => /^m_/.test(k))]) assert(cols.has(k), `${k} is in the codebook`);
  assert.deepEqual(mCols(dropTraces(rows, 'trials')).filter(k => M.CAPTURED_COLUMNS.has(k)), [], 'answers-only downloads leave the captured ones out');

  // Turned off during a session: nothing new is made and the columns go; turned on again, the stored ones return.
  const off = structuredClone(c); delete off.measures;
  const v1 = await C.saveContent(store, type, off, 'Tester', c.version, NOW); assert(!v1.error && !v1.errors, JSON.stringify(v1));
  const t2 = a.plan.trials[1], r2 = await E.saveTrial(S, yes, 1, t2.index, { final: { judgment: 'benign', confidence: 80, rtMs: 5000 }, rtMs: 5000, answerLog: [], rawEvents: raw, reading: [5] }, NOW);
  assert(!r2.error, r2.error);
  assert.deepEqual(mCols(Object.values(await exported(S, store)).flat()), []);
  const now = await C.getContent(store, type), v2 = await C.saveContent(store, type, { ...structuredClone(now), measures: on(type.id) }, 'Tester', now.version, NOW); assert(!v2.error && !v2.errors);
  const again = (await exported(S, store)).trials.filter(r => r.code === yes);
  assert.deepEqual(again.map(r => r.m_read).sort(), ['', '1200|0']);
}
// Agreed before the switch: opening the page again later does not add the measures.
{
  const { store, S } = await setup(null), code = await person(S, null), c = await C.getContent(store, type);
  const r = await C.saveContent(store, type, { ...structuredClone(c), measures: on(type.id) }, 'Tester', c.version, NOW); assert(!r.error && !r.errors);
  await E.consent(S, code, true, NOW + 5000, { measures: ['reading', 'typing'] });
  assert.equal((await E.startSession(S, code, NOW + 6000)).measures, undefined);
}
// ---------- settings ----------
{
  const errs = m => { const e = []; M.validateMeasures({ measures: m, survey: {} }, type.id, e); return e; };
  assert.deepEqual(errs(on(type.id)), []);
  assert(errs(on(type.id, null, { minAnswerMs: 5 })).length, 'threshold out of range');
  const list = async measures => { const { S, store } = await setup(measures); const r = await launchChecklist(S, await C.getContent(store, type), {}); return (r.items || r).find(x => x.id === 'behavior_measures'); };
  assert(await list(on(type.id, ['typing'])), 'the launch checklist asks about consent and IRB');
}
console.log('optional behavior measures: off by default, consent, summaries, statistics, exports');
