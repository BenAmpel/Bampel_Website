// Saves that fail part-way, finished by the browser's retry; and the backup of records that are rewritten after they are first
// stored. Writes are made to fail one at a time, at every step of each save, on an in-memory store with invented answers.
import assert from 'node:assert/strict';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import { runBackup, purgeParticipant, compareWithMirror } from '../../netlify/lib/lab/backup.mjs';
import { memStore } from './memstore.mjs';

const study = async (id, over = {}) => {
  const S = { store: memStore(), type: { ...TYPES[id], ...over }, study: { id: 'repair-test', codePrefix: 'ZZ' } };
  const c = await C.getContent(S.store, S.type), p = await E.createTestParticipant(S, S.type.conditionsOf(c)[0]);
  await E.consent(S, p.code, true); return { S, code: p.code };
};
// Fails the first write whose key matches; the store works again after that.
const failOnce = (store, re) => { const real = {}; let hit = false;
  for (const m of ['set', 'setIf']) { real[m] = store[m]; store[m] = async (k, ...r) => { if (!hit && re.test(k)) { hit = true; throw new Error('storage down'); } return real[m].call(store, k, ...r); }; }
  return () => { Object.assign(store, real); assert(hit, 'the failure was reached: ' + re); }; };
const fails = async p => p.then(() => { throw new Error('should have failed'); }, e => assert.equal(e.message, 'storage down'));

// ---------- the start of a session ----------
{
  const { S, code } = await study('vignettes'), end = failOnce(S.store, /^started\//);
  await fails(E.startSession(S, code)); end();
  assert.equal((await S.store.list(`started/${code}/`)).length, 0);
  await E.startSession(S, code); await E.startSession(S, code);
  const keys = await S.store.list(`started/${code}/`), plan = await S.store.get(`plans/${code}/s1`);
  assert.deepEqual(keys, [`started/${code}/s1-${plan.createdAt}`], 'one start mark, at the time the plan was made');
}
// ---------- the end of a session ----------
{
  const { S, code } = await study('vignettes'); const plan = await E.startSession(S, code);
  for (const t of plan.trials) assert((await E.saveTrial(S, code, 1, t.index, { answers: {}, rtMs: 5 })).ok);
  const end = failOnce(S.store, /^done\//), T = Date.now();
  await fails(E.saveSurvey(S, code, 1, 'post', {}, T)); end();
  const r = await E.saveSurvey(S, code, 1, 'post', {}, T + 60000);
  assert(r.ok && r.repeat); await E.saveSurvey(S, code, 1, 'post', {}, T + 90000);
  assert.deepEqual(await S.store.list(`done/${code}/`), [`done/${code}/s1-${T}`], 'completed once, at the time the answers arrived');
}
// ---------- screening ----------
for (const re of [/^screenout\//, /^participants\//]) {
  const { S, code } = await study('vignettes', { screenSurvey: (c, kind) => kind === 'pre' ? 'ineligible:test' : null }); await E.startSession(S, code);
  const end = failOnce(S.store, re); await fails(E.saveSurvey(S, code, 1, 'pre', {})); end();
  const r = await E.saveSurvey(S, code, 1, 'pre', {});
  assert(r.screenedOut, 'the retry still ends the study'); assert((await S.store.get(`participants/${code}`)).screenedOut); assert(await S.store.get(`screenout/${code}`));
}
{
  const { S, code } = await study('vignettes', { screenOutReason: () => 'check_failed:test' }); await E.startSession(S, code);
  const end = failOnce(S.store, /^screenout\//); await fails(E.saveTrial(S, code, 1, 0, { answers: {} })); end();
  assert((await E.saveTrial(S, code, 1, 0, { answers: {} })).screenedOut);
  assert((await S.store.get(`participants/${code}`)).screenedOut);
  await E.deleteParticipant(S, code); assert.deepEqual((await S.store.list('')).filter(k => k.includes(code)), [], 'nothing about a deleted participant is left');
}

// ---------- the backup ----------
{
  const main = memStore(), back = memStore(), now = 1.8e12, H = 3600e3, old = now - 5 * 24 * H;
  await main.set(`started/A/s1-${now - H}`, { at: 1 }); await main.set(`views/OLD/s1/t0/${old}`, { at: 1 });
  for (const p of ['A', 'OLD']) { await main.set(`data/${p}/s1/dq`, { n: 1 }); await main.set(`chats/${p}/s1/t0/001`, { user: 'readable' }); await main.set(`data/${p}/s1/t0`, { a: 1 }); }
  await main.set('screenout/A', { at: 1 }); await main.set('lock/structure', { at: 1 });
  assert((await runBackup(main, back, { now })).complete);
  assert(await back.get('m/screenout/A')); assert(await back.get('m/lock/structure'));
  for (const p of ['A', 'OLD']) { await main.set(`data/${p}/s1/dq`, { n: 2 }); await main.set(`chats/${p}/s1/t0/001`, { user: 'sealed' }); }
  let sets = []; const real = back.set; back.set = async (k, v) => { sets.push(k); return real.call(back, k, v); };
  const r = await runBackup(main, back, { now: now + H }); back.set = real;
  assert.deepEqual(sets.filter(k => k.startsWith('m/')).sort(), ['m/chats/A/s1/t0/001', 'm/data/A/s1/dq'], 'only the recently active participant is copied again');
  assert.equal((await back.get('m/chats/A/s1/t0/001')).user, 'sealed', 'no readable copy of a sealed conversation stays behind'); assert.equal((await back.get('m/data/A/s1/dq')).n, 2);
  assert(r.complete); assert.deepEqual((await compareWithMirror(main, back)).differing.sort(), ['chats/OLD/s1/t0/001', 'data/OLD/s1/dq'], 'older copies that differ are still found by the comparison');
  await purgeParticipant(back, 'A', 'x'); assert.equal(await back.get('m/screenout/A'), null);
  // once the participant has been quiet for a while, nothing is written again
  await main.set('started/B/s1-' + (now - H), { at: 1 }); await main.set('data/B/s1/dq', { n: 1 }); await runBackup(main, back, { now: now + 8 * H });
  sets = []; back.set = async (k, v) => { sets.push(k); return real.call(back, k, v); }; await runBackup(main, back, { now: now + 9 * H }); back.set = real;
  assert.deepEqual(sets.filter(k => k.startsWith('m/')), [], 'no writes for participants who finished hours ago');
  // a key that is listed but reads as empty is reported, not counted as copied, and copied when it can be read
  await main.set('data/A/s1/t9', { a: 9 }); const get = main.get; main.get = async k => k === 'data/A/s1/t9' ? null : get.call(main, k);
  const e = await runBackup(main, back, { now: now + 9 * H }); assert.equal(e.gone, 1); assert.equal(await back.get('m/data/A/s1/t9'), null); main.get = get;
  await runBackup(main, back, { now: now + 10 * H }); assert(await back.get('m/data/A/s1/t9'));
}
// ---------- measures too large to keep are flagged, for every way a type stores them ----------
for (const id of ['vignettes', 'alert-triage', 'reaction']) {
  const { S, code } = await study(id); await E.startSession(S, code);
  const save = (i, traces) => E.saveTrial(S, code, 1, i, { answers: {}, traces });
  await save(0, { traceVersion: 'x', clicks: 1, big: 'x'.repeat(60000) }); await save(1, { traceVersion: 'x', clicks: 1 });
  const row = async i => E.trialRow(S, await S.store.get(`data/${code}/s1/t${i}`), {}), big = await row(0), ok = await row(1);
  assert.equal(big.traces_dropped, 1, id); assert.equal(big.clicks, ''); assert.equal(ok.traces_dropped, 0); assert.equal(ok.clicks, 1);
}
console.log('repair-backup ok');
