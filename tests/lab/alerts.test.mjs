// Owner alerts (netlify/lib/lab/alerts.mjs) and restoring from the backup mirror (backup.mjs restoreFromMirror,
// compareWithMirror; scripts/lab/restore.mjs). No network: mail and the webhook go to a stand-in fetch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { memStore } from './memstore.mjs';
import { core } from './compat.mjs';
import { runBackup, restoreFromMirror, compareWithMirror } from '../../netlify/lib/lab/backup.mjs';
import { healthCheck, sendAlert, runAlerts, recordError, alertTargets, THROTTLE_MS, DOWNLOAD_STALE_MS } from '../../netlify/lib/lab/alerts.mjs';
import { handle } from '../../netlify/lib/lab/router.mjs';
import { blobsStore } from '../../netlify/lib/lab/store.mjs';
import { fileBlobs } from '../../scripts/lab/filestore.mjs';

const now = Date.UTC(2026, 11, 21, 15);
const calls = [];
const fakeFetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ id: 'm1' }) }; };
const env = { LAB_MAIL_PROVIDER: 'resend', LAB_MAIL_API_KEY: 'test-key', LAB_MAIL_FROM: 'Lab <lab@example.edu>', LAB_ALERT_EMAIL: 'owner@example.edu, bad address', LAB_ALERT_WEBHOOK: 'https://hooks.example.com/x' };

// ---------- targets ----------
assert.deepEqual(alertTargets(env), { emails: ['owner@example.edu'], webhook: 'https://hooks.example.com/x' });
assert.deepEqual(alertTargets({ LAB_ALERT_EMAIL: 'owner@example.edu' }).emails, [], 'no email target without the lab mail settings');
assert.equal(alertTargets({ LAB_ALERT_WEBHOOK: 'http://insecure.example.com' }).webhook, '', 'webhook must be https');

// ---------- health check ----------
const registry = memStore();
const main = memStore(), mirror = memStore();
const studies = [{ id: 'live', listed: true }, { id: 'draft', listed: false }, { id: 'old', listed: true, archived: true }];
const stores = { live: [main, mirror], draft: [memStore(), memStore()], old: [memStore(), memStore()] };
const ctx = { registry, studies, backupFor: s => stores[s.id][1], studyStore: s => stores[s.id][0] };
const keys = ps => ps.map(p => p.key).sort();

// a listed study with no backup yet and no participants: only the backup alert; unlisted and archived studies are skipped
assert.deepEqual(keys(await healthCheck({ ...ctx, now })), ['backup:live']);
// participants, a fresh complete backup, a failed self-test, no download yet
const p = await core.createTestParticipant(main, 'control', now); await core.consent(main, p.code, true, now);
await runBackup(main, mirror, { now });
await main.set('meta/last-selftest', { at: now, passed: 10, failed: 2, by: 'Ben' });
let probs = await healthCheck({ ...ctx, now });
assert.deepEqual(keys(probs), ['download:live', 'selftest:live']);
assert(!JSON.stringify(probs).includes(p.code), 'alerts never name a participant');
// a download in the last week clears the reminder; a passing self-test clears that alert
await main.set('meta/last-download', { at: now - 86400000, by: 'Ben' });
await main.set('meta/last-selftest', { at: now, passed: 12, failed: 0, by: 'Ben' });
assert.deepEqual(keys(await healthCheck({ ...ctx, now })), []);
// four hours later with no complete backup: stalled
assert.deepEqual(keys(await healthCheck({ ...ctx, now: now + 4 * 3600000 })), ['backup:live']);

// server errors in the last hour are counted by study and route; week-old ones are removed
await recordError(registry, { study: 'live', route: 'save-trial', err: new TypeError('x has participant text') }, now - 60000);
await recordError(registry, { study: 'live', route: 'save-trial', err: new Error('y') }, now - 30000);
await recordError(registry, { study: 'live', route: 'login', err: new Error('z') }, now - 8 * 86400000);
probs = await healthCheck({ ...ctx, now });
const api = probs.find(x => x.key === 'api-errors');
assert(api && /2 server errors/.test(api.subject) && /2 x live save-trial/.test(api.text), JSON.stringify(api));
const errVals = await Promise.all((await registry.list('errors/')).map(k => registry.get(k)));
assert(!/participant text/.test(JSON.stringify(errVals) + JSON.stringify(api)), 'error messages are never stored or sent');
assert.equal(errVals.length, 2, 'week-old errors removed');

// ---------- sending and throttling ----------
const a = { key: 'selftest:live', subject: 'Lab: self-test failed for "live"', text: 't' };
let r = await sendAlert(env, registry, a, { now, fetchImpl: fakeFetch });
assert.deepEqual(r, { sent: true, via: ['email', 'webhook'] });
assert.equal(calls.length, 2);
assert(JSON.stringify(calls[0].body).includes('owner@example.edu'));
assert(/self-test failed/.test(calls[1].body.text));
r = await sendAlert(env, registry, a, { now: now + 3600000, fetchImpl: fakeFetch });
assert.deepEqual(r, { sent: false, reason: 'throttled' }, 'the same problem an hour later sends nothing');
r = await sendAlert(env, registry, a, { now: now + THROTTLE_MS + 1, fetchImpl: fakeFetch });
assert.equal(r.sent, true, 'sent again after the throttle window');
assert.deepEqual(await sendAlert({}, registry, a, { now }), { sent: false, reason: 'no_target' });
const failing = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' });
assert.deepEqual(await sendAlert(env, registry, { ...a, key: 'other' }, { now, fetchImpl: failing }), { sent: false, reason: 'send_failed' });
assert(!(await registry.get('alerts/state/other')), 'a failed send is retried next hour');
assert((await registry.list('audit/')).length >= 2, 'sent alerts are in the lab activity log');
// the download reminder has its own weekly throttle
await main.delete('meta/last-download');
const t1 = now + 2 * THROTTLE_MS;
const res = await runAlerts(ctx, env, { now: t1, fetchImpl: fakeFetch });
assert(res.some(x => x.key === 'download:live' && x.sent), JSON.stringify(res));
const again = await runAlerts(ctx, env, { now: t1 + THROTTLE_MS + 1, fetchImpl: fakeFetch });
assert(again.some(x => x.key === 'download:live' && !x.sent), 'download reminder at most weekly');
assert(DOWNLOAD_STALE_MS > THROTTLE_MS);
console.log('alerts: targets, stalled backup, failed self-test, download reminder, server errors, throttle, no participant data');

// ---------- the router records 500s ----------
{
  const mem = new Map();
  const getStore = ({ name }) => {
    if (!mem.has(name)) mem.set(name, memStore({ name }));
    const m = mem.get(name), broken = name === 'verification-study';
    return { get: async k => { if (broken) throw new Error('storage down'); return m.get(k); },
      setJSON: async (k, v, o = {}) => { if (o.onlyIfNew || o.onlyIfMatch) return { modified: await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }) }; await m.set(k, v); return { modified: true }; },
      delete: async k => m.delete(k), list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { if (broken) throw new Error('storage down'); yield { blobs: (await m.list(prefix)).map(key => ({ key })) }; } }),
      getWithMetadata: async k => { if (broken) throw new Error('storage down'); const g = await m.getMeta(k); return g ? { data: g.data, etag: g.etag } : null; } };
  };
  const resp = await handle(new Request('https://bampel.test/api/lab/verification/content', { headers: { 'x-nf-client-connection-ip': '10.0.0.1' } }), { getStore, env: {}, now: () => now });
  assert.equal(resp.status, 500, await resp.text());
  const reg = mem.get('lab-registry');
  assert.equal((await reg.list('errors/')).length, 1, 'a 500 is recorded for the hourly check');
}
console.log('router: a server error is recorded');

// ---------- restore ----------
{
  const restored = memStore();
  const dry = await restoreFromMirror(mirror, restored);
  assert.equal(dry.dryRun, true); assert(dry.copied > 0); assert.equal((await restored.list('')).length, 0, 'a dry run writes nothing');
  const done = await restoreFromMirror(mirror, restored, { dryRun: false });
  assert.equal(done.copied, dry.copied);
  const cmp = await compareWithMirror(restored, mirror);
  assert(cmp.ok && cmp.checked === done.copied, JSON.stringify(cmp));
  assert.deepEqual(await restored.get(`participants/${p.code}`), await mirror.get(`m/participants/${p.code}`));
  // existing different values are kept and listed unless overwrite
  await restored.set(`participants/${p.code}`, { changed: true });
  const keep = await restoreFromMirror(mirror, restored, { dryRun: false });
  assert.equal(keep.skipped, 1); assert.deepEqual(keep.conflicts, [`participants/${p.code}`]);
  assert.deepEqual(await restored.get(`participants/${p.code}`), { changed: true });
  const over = await restoreFromMirror(mirror, restored, { dryRun: false, overwrite: true });
  assert.equal(over.copied, 1); assert.notDeepEqual(await restored.get(`participants/${p.code}`), { changed: true });
  // a budget stops early and next continues where it stopped
  const step = await restoreFromMirror(mirror, memStore({ latency: 5 }), { dryRun: true, budgetMs: -1 });
  assert.equal(step.done, false);
  // compare notices a record added since the last backup
  await main.set('meta/new-thing', { x: 1 });
  assert((await compareWithMirror(main, mirror)).missing.includes('meta/new-thing'));
}
console.log('restore: dry run, apply, identical copy, conflicts kept unless overwrite, resumable');

// ---------- the restore script, on a local data folder ----------
{
  const here = dirname(fileURLToPath(import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), 'lab-restore-'));
  try {
    const gs = fileBlobs(tmp);
    const live = blobsStore(gs, 'verification-study'), bk = blobsStore(gs, 'verification-backup');
    const q = await core.createTestParticipant(live, 'control', now);
    await runBackup(live, bk, { now });
    const script = join(here, '../../scripts/lab/restore.mjs');
    const run = args => execFileSync(process.execPath, [script, ...args, '--local', tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const drill = run(['--drill', '--study', 'verification']);
    assert(/DRILL PASSED/.test(drill), drill);
    const dryOut = run(['--study', 'verification', '--to', 'verification-restored']);
    assert(/DRY RUN/.test(dryOut)); assert.equal((await blobsStore(gs, 'verification-restored').list('')).length, 0);
    run(['--study', 'verification', '--to', 'verification-restored', '--apply']);
    assert.deepEqual(await blobsStore(gs, 'verification-restored').get(`participants/${q.code}`), await live.get(`participants/${q.code}`));
    assert.throws(() => run(['--study', 'nope']), e => /No study/.test(String(e.stderr)));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
console.log('restore script: drill passes, dry run writes nothing, --apply restores, unknown study refused');
