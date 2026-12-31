import { core } from './compat.mjs';
import { runBackup, backupStudies, backupStatus, purgeParticipant } from '../../netlify/lib/lab/backup.mjs';
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';
const main = memStore(), backup = memStore({ latency: 1 });
const now = Date.UTC(2026, 9, 5, 15);
// two participants with some answers
const ps = [];
for (const cond of ['control', 'ai_first']) {
  const p = await core.createTestParticipant(main, cond, now); await core.consent(main, p.code, true, now);
  const plan = await core.startSession(main, p.code, now);
  await core.saveTrial(main, p.code, 1, 'practice', {}, now);
  for (const t of plan.trials.slice(0, 3)) await core.saveTrial(main, p.code, 1, t.index, { final: { judgment: 'benign' }, rawEvents: [{ t: 1 }] }, now);
  ps.push(p);
}
await core.login(main, { email: 'a@gsu.edu', confirm: true }, now);
// first run copies everything
const r1 = await runBackup(main, backup, { now });
assert(r1.complete && r1.copied > 0 && r1.pending === 0);
const studyKeys = (await Promise.all(['participants/', 'data/', 'raw/', 'plans/', 'contact/', 'cond/', 'meta/', 'consent/', 'started/'].map(p => main.list(p)))).flat();
for (const k of studyKeys) assert.deepEqual(await backup.get('m/' + k), await main.get(k), 'mirror differs for ' + k);
// second run copies only changed records (participants, meta) plus anything new
const p0 = ps[0], plan0 = await core.startSession(main, p0.code, now);
await core.saveTrial(main, p0.code, 1, plan0.trials[3].index, { final: { judgment: 'malicious' } }, now);
await core.setTest(main, p0.code, false);
const r2 = await runBackup(main, backup, { now: now + 3600e3 });
const mutable = (await main.list('participants/')).length + (await main.list('meta/')).length + (await main.list('admins/')).length + ((await main.get('content/current')) ? 1 : 0);
assert(r2.copied <= mutable + 2, `second run should be incremental (copied ${r2.copied})`);
assert.equal((await backup.get(`m/participants/${p0.code}`)).test, false, 'changed record recopied');
assert(await backup.get(`m/data/${p0.code}/s1/t${plan0.trials[3].index}`), 'new answer copied');
// budget: a run that runs out of time resumes next time
const big = memStore(), bb = memStore({ latency: 5 });
for (let i = 0; i < 3000; i++) await big.set(`data/X/s1/t${i}`, { i });
const a = await runBackup(big, bb, { budgetMs: 50 }); assert(!a.complete && a.pending > 0);
let guard = 0, b; do { b = await runBackup(big, bb, { budgetMs: 50 }); } while (!b.complete && ++guard < 100);
assert(b.complete && (await bb.list('m/data/X/')).length === 3000);
assert.equal((await backupStatus(bb)).complete, true);
// A large study: listing takes time in proportion to the keys listed (as on Netlify), longer than the whole budget.
const slowList = (store, msPer1000) => ({ ...store, lists: [], async list(p) { const ks = await store.list(p); this.lists.push(p); await new Promise(r => setTimeout(r, ks.length / 1000 * msPer1000)); return ks; } });
const fill = async (n, people) => { const s = memStore(); for (let i = 0; i < people; i++) await s.set(`participants/P${i}`, { i }); for (let i = 0; i < n; i++) await s.set(`${['data', 'views', 'raw'][i % 3]}/P/s1/t${i}`, { i }); return s; };
{
  const src = await fill(6000, 500), main2 = slowList(src, 40), mem = memStore({ latency: 5 }), mirror2 = slowList(mem, 40);
  for (let i = 0; i < 500; i++) await mem.set(`m/participants/P${i}`, { old: true });   // already mirrored, and changed since
  const first = await runBackup(main2, mirror2, { budgetMs: 60 });
  assert(first.copied > 0, 'a budget shorter than the listing still copies');
  assert(!first.complete && first.keysInMirror === 500 + first.copied, 'new answers are copied before participant records are refreshed');
  let runs = 1, r; do { r = await runBackup(main2, mirror2, { budgetMs: 60 }); } while (!r.complete && ++runs < 60);
  assert(r.complete, 'a large study finishes over several runs');
  assert.equal((await mem.get('m/participants/P7')).old, undefined, 'changed records are refreshed in the end');
  assert.equal(r.keysInMirror, (await mem.list('m/')).length, 'the mirror count is right without listing it again');
  mirror2.lists.length = 0; await runBackup(main2, mirror2, { budgetMs: 60 });
  assert(!mirror2.lists.includes('m/') && new Set(mirror2.lists).size === mirror2.lists.length, 'the mirror is listed by prefix, once');
}
// a record that fails to copy stays pending; the others are copied and the next run picks it up
{
  const src = await fill(30, 2), mirror3 = memStore(); let bad = true;
  const flaky = { ...src, get: async k => { if (bad && k === 'data/P/s1/t3') throw new Error('storage'); return src.get(k); } };
  const x = await runBackup(flaky, mirror3); assert(!x.complete && x.failed === 1 && x.pending === 1 && x.copied === 31);
  bad = false; assert((await runBackup(flaky, mirror3)).complete);
}
// all studies: smallest first, one broken study does not stop the rest, one being deleted is skipped, the large one gets the spare time
{
  const S = { large: [await fill(3000, 5), memStore({ latency: 1 })], broken: [{ list: async () => { throw new Error('storage'); } }, memStore()], small: [await fill(10, 1), memStore()], gone: [await fill(5, 1), memStore()] };
  await S.large[1].set('state/backup', { keysInStudy: 3005 });
  const seen = {}, order = [];
  await backupStudies([{ id: 'large' }, { id: 'broken' }, { id: 'small' }, { id: 'gone', deletingAt: 1 }], { studyStore: s => S[s.id][0], backupFor: s => S[s.id][1], deadline: Date.now() + 9000, report: (s, r) => { seen[s.id] = r; order.push(s.id); } });
  assert.deepEqual(order, ['broken', 'small', 'large']);
  assert(seen.broken.error && seen.small.complete && seen.large.complete);
  assert.equal((await S.gone[1].list('')).length, 0);
}
// withdrawal: purge removes every copy of that participant
const removed = await purgeParticipant(backup, p0.code, p0.condition);
assert(removed > 0);
assert.equal((await backup.list(`m/data/${p0.code}/`)).length + (await backup.list(`m/raw/${p0.code}/`)).length + (await backup.list(`m/plans/${p0.code}/`)).length, 0);
assert.equal(await backup.get(`m/participants/${p0.code}`), null);
assert((await backup.list(`m/data/${ps[1].code}/`)).length > 0, 'other participants untouched');
console.log('backup: full copy, incremental runs, changed records recopied, resumes after time budget, large studies progress every run, failures stay pending, purge on withdrawal');
console.log('ALL BACKUP TESTS PASSED');
