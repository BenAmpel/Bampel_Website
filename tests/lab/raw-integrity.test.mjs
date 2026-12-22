// The raw event log at rest. Typed text never reaches it (from any client version, with or without a study key), and a
// raw log whose write failed is stored by the retry. All data here is made up.
import assert from 'node:assert/strict';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import * as SL from '../../netlify/lib/lab/seal.mjs';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import * as R from '../../netlify/lib/lab/rawlog.mjs';
import { memStore } from './memstore.mjs';

async function setup(typeId, { key = false, content = null } = {}) {
  const type = TYPES[typeId], store = memStore();
  const S = { store, type, study: { id: 'st-' + typeId, name: 'Test', type: typeId, codePrefix: 'TS', seedId: 'st-v1' }, env: {} };
  const c = C.normalize({ ...C.defaultContent(type), ...(content || {}) }, type);
  assert.deepEqual(C.validateContent(c, type), []);
  assert(!(await C.saveContent(store, type, c, 'Tester', 0)).error);
  C.clearContentCache(store);
  if (key) await SL.setSealKey(store, SL.generateKeys('t').publicKey, { name: 'Tester' });
  const p = await E.createTestParticipant(S, type.conditionsOf(c)[0]), code = p.code;
  assert(code, JSON.stringify(p));
  await E.consent(S, code, true);
  let plan = await E.startSession(S, code);
  if (plan.surveyPre?.length && !plan.preDone) {
    await E.saveSurvey(S, code, 1, 'pre', { answers: Object.fromEntries(plan.surveyPre.filter(q => q.type === 'scale').map(q => [q.id, 4])) });
    plan = await E.startSession(S, code);
  }
  return { S, store, code, plan };
}
const dump = async (store, prefix) => JSON.stringify(await Promise.all((await store.list(prefix)).map(k => store.get(k))));
const typed = ['Z~', 'Z~xsecret', 'Z~xsecret draft'];   // what a client sends as a person types. '~' cannot occur in base64 or hex, so encrypted data never matches by chance
const events = field => [{ t: 10, type: 'item_begin', item: 't0' }, ...typed.map((value, i) => ({ t: 20 + i, type: 'answer', item: 't0', field, value })),
  { t: 40, type: 'answer', item: 't0', field: 'suspicion', value: '4' }, { t: 50, type: 'item_end', item: 't0' }];

// ---------- typed text ----------
for (const key of [false, true]) {
  const { S, store, code } = await setup('vignettes', { key });
  const r = await E.saveTrial(S, code, 1, 0, { answers: { why: typed[2] }, rtMs: 900, rawEvents: events('why') });
  assert(r.ok, JSON.stringify(r));
  const raw = await dump(store, 'raw/');
  assert(!raw.includes('Z~'), `typed text is readable in the raw log (key: ${key})`);
  const rows = await E.rawEventRows(S, code);
  assert.deepEqual(rows.filter(x => x.field === 'why').map(x => JSON.parse(x.details).len), typed.map(x => x.length), 'the length of each state is kept');
  assert.equal(rows.find(x => x.field === 'suspicion').value, '4', 'an answer to a closed question is kept');
  if (key) assert(!(await dump(store, '')).includes('Z~'), 'with a study key no readable copy exists anywhere in the store');
}

// ---------- writes that fail ----------
const numbered = (count = 6, extra = {}) => Array.from({ length: count }, (_, i) => ({ n: 100 + i, t: 10 * i, item: 't0', type: i === 0 ? 'item_begin' : i === count - 1 ? 'item_end' : 'move',
  ...(i === 0 ? { wall: 1.8e12, load: 'abc123' } : i === count - 1 ? { wall: 1.8e12 + 10 * i } : { x: i, y: i, pt: 'mouse' }), ...extra }));
const failing = (store, bad, times) => { const real = {}; let n = 0;
  for (const m of ['set', 'setIf']) { real[m] = store[m]; store[m] = async (k, ...r) => { if (bad(k) && n++ < times) throw new Error('storage down'); return real[m].call(store, k, ...r); }; }
  return () => Object.assign(store, real); };
const trial0 = async (S, code) => S.store.get(`data/${code}/s1/t0`), body = rawEvents => ({ answers: {}, rtMs: 900, rawEvents });
{ // one failed raw write: stored by the second attempt inside the same save
  const { S, store, code } = await setup('vignettes'), restore = failing(store, k => k.startsWith('raw/'), 1);
  assert((await E.saveTrial(S, code, 1, 0, body(numbered()))).ok); restore();
  const rec = await trial0(S, code), [log] = await E.exportRaw(S, code);
  assert.equal(rec.data.raw.lost, undefined); assert.equal(log.check, 'match'); assert.equal(log.events.length, 6);
}
{ // the raw log cannot be stored at all: the answers are kept, and record and exports say the log is lost
  const { S, store, code } = await setup('vignettes'), restore = failing(store, k => k.startsWith('raw/'), Infinity);
  assert((await E.saveTrial(S, code, 1, 0, body(numbered()))).ok); restore();
  const rec = await trial0(S, code);
  assert.equal(rec.data.raw.lost, true); assert.equal(E.trialRow(S, rec, {}).raw_status, 'lost');
  assert.deepEqual((await E.rawEventRows(S, code)).map(r => [r.type, r.log_check]), [['log_lost', 'lost']]);
}
{ // the record's own write fails after the log is in: the browser's retry completes both, once
  const { S, store, code } = await setup('vignettes'), restore = failing(store, k => k === `data/${code}/s1/t0`, 1);
  assert.equal(await E.saveTrial(S, code, 1, 0, body(numbered())).then(() => 'ok', () => 'failed'), 'failed');
  assert.equal((await E.exportRaw(S, code))[0].check, 'orphan'); restore();
  assert((await E.saveTrial(S, code, 1, 0, body(numbered(8)))).ok);
  const [log] = await E.exportRaw(S, code); assert.equal(log.check, 'match'); assert.equal(log.events.length, 8);
}

// ---------- duplicates, changes and losses in storage ----------
{
  const { S, store, code } = await setup('vignettes');
  assert((await E.saveTrial(S, code, 1, 0, body(numbered()))).ok);
  assert.equal((await E.saveTrial(S, code, 1, 0, body(numbered(9)))).repeat, true, 'a second save changes nothing');
  assert.equal((await E.exportRaw(S, code))[0].check, 'match');
  const key = `raw/${code}/s1/t0`, kept = await store.get(key);
  await store.set(key, { ...kept, events: kept.events.map((e, i) => i === 2 ? { ...e, x: 999 } : e) });
  assert.equal((await E.exportRaw(S, code))[0].check, 'mismatch', 'one changed coordinate is detected');
  await store.delete(key);
  assert.deepEqual((await E.rawEventRows(S, code)).map(r => r.type), ['log_missing'], 'a deleted log is reported, not silently absent');
}
{ // two different saves of the same trial at the same moment: one record wins; if the other's log is under it, that shows
  const { S, code } = await setup('vignettes');
  const both = await Promise.all([E.saveTrial(S, code, 1, 0, body(numbered(6))), E.saveTrial(S, code, 1, 0, body(numbered(9)))]);
  assert(both.every(r => r.ok)); assert.equal(both.filter(r => r.repeat).length, 1);
  const rec = await trial0(S, code), [log] = await E.exportRaw(S, code);
  assert.equal(log.check, rec.data.raw.kept === log.events.length ? 'match' : 'mismatch');
}

// ---------- what arrived ----------
const status = ev => R.rawStatus(R.prepareRaw(ev, {}).summary), ok = numbered(10);
assert.equal(status(ok), 'complete');
assert.equal(status(ok.filter((_, i) => i !== 4)), 'gaps'); assert.equal(R.prepareRaw(ok.filter((_, i) => i !== 4 && i !== 5), {}).summary.seq.missing, 2);
assert.equal(status([...ok.slice(0, 5), ok[4], ...ok.slice(5)]), 'gaps', 'an event twice');
assert.equal(status([ok[0], ok[2], ok[1], ...ok.slice(3)]), 'gaps', 'out of order');
assert.equal(status(ok.slice(0, -1)), 'gaps', 'the end is missing'); assert.equal(status(ok.slice(1)), 'gaps', 'the start is missing');
assert.equal(status(ok.map(({ n, ...e }) => e)), 'unverified', 'a client from before the numbering'); assert.equal(R.rawStatus(undefined), '');
assert.equal(R.prepareRaw(ok, {}).summary.clockDiffMs, 0); assert.equal(R.prepareRaw(ok, {}).summary.load, 'abc123');
assert.equal(R.prepareRaw(ok.map((e, i) => i === 9 ? { ...e, wall: e.wall + 60000 } : e), {}).summary.clockDiffMs, 60000, 'a sleep or clock change shows');
{ // too long: thinning and cutting are recorded, and are not mistaken for events lost on the way
  const thin = R.prepareRaw(numbered(30000), {}).summary; assert.equal(thin.sent, 30000); assert.equal(thin.kept + thin.thinned, 30000); assert.equal(thin.seq.missing, 0); assert.equal(R.rawStatus(thin), 'thinned');
  const cut = R.prepareRaw(numbered(30000, {}).map((e, i) => i && i < 29999 ? { ...e, type: 'key_down', k: 'char' } : e), {}).summary; assert.equal(cut.kept, 20000); assert.equal(cut.cut, 10000); assert.equal(R.rawStatus(cut), 'cut');
}

// ---------- the redaction rule ----------
const plan = { questions: [{ id: 'why', type: 'text' }, { id: 'age', type: 'number' }, { id: 'pick', type: 'multi', options: [{ value: 'a' }, { value: 'b' }] }, { id: 'r', type: 'slider' },
  { id: 'm', type: 'matrix', rows: [{ id: 'm1' }], options: [{ value: 'x' }] }], trials: [{ item: { ask: [{ id: 'dup', type: 'text' }, { id: 'dup', type: 'scale' }] } }] };
const one = (field, value, type = 'answer') => R.redactEvents([{ t: 1, type, field, value }], R.fieldRules(plan)).events[0];
for (const [f, v] of [['pick', ['a', 'b']], ['r', '42.5'], ['m1', 'x'], ['decision', 'report'], ['ai_shown', true], ['answer', '{"choices":[0,2]}'], ['pick', null]]) assert.deepEqual(one(f, v).value, v, f);
for (const [f, v, len] of [['why', 'Z~', 2], ['age', '34', 2], ['age', 34, 2], ['pick', ['a', 'Z~'], 10], ['pick', 'Z~', 2], ['r', '4 Z~', 4], ['dup', '4', 1], ['unknown', 'Z~', 2], ['answer', '{"text":"Z~ me"}', 5], ['answer', '{"number":"12"}', 2], ['decision', { a: 'Z~' }, 10]]) {
  assert.equal('value' in one(f, v), false, f); assert.equal(one(f, v).len, len, f + ' ' + JSON.stringify(v)); }
assert(!JSON.stringify(R.redactEvents([{ t: 1, type: 'key_down', k: 'char', key: 'Z~', note: { a: 'Z~' }, value: 'Z~' }], new Map())).includes('Z~'), 'properties TraceLab does not define are dropped');

// ---------- logs stored by an earlier version ----------
{
  const { S, store, code } = await setup('vignettes');
  await store.set(`raw/${code}/s1/t0`, { code, session: 1, index: 0, events: events('why') });
  const before = await dump(store, 'raw/'), out = JSON.stringify([await E.exportRaw(S, code), await E.rawEventRows(S, code)]);
  assert(!out.includes('Z~'), 'typed text in an older log does not leave through an export'); assert(out.includes('"value":"4"'));
  assert.equal(await dump(store, 'raw/'), before, 'and the stored log is not changed');
}
console.log('raw-integrity ok');
