#!/usr/bin/env node
// Restore a study (or the lab registry) from its hourly backup mirror. Reads by default; writes only with --apply.
//
//   node scripts/lab/restore.mjs --study <id> [--to <store name>] [--apply] [--overwrite] [--local .lab-data]
//   node scripts/lab/restore.mjs --registry [--to <store name>] [--apply] [--local .lab-data]
//   node scripts/lab/restore.mjs --drill --study <id> [--local .lab-data]
//
// Where the stores are: with --local <folder>, the folder `npm run lab` uses. Otherwise Netlify Blobs, with NETLIFY_SITE_ID
// and NETLIFY_AUTH_TOKEN (a personal access token) in the environment.
//
// --to       the store to restore into (default: the study's own store, lab-<id>). Restoring into a new, empty store and
//            checking it first is the safe order; then point the study at it, or restore in place.
// --apply    write. Without it the script reports what it would copy and any conflicts, and writes nothing.
// --overwrite  replace keys that already exist with different values (default: keep them and list them as conflicts).
// --drill    the rehearsal: restore the mirror into a new scratch store (lab-<id>-drill-<time>), compare it with the live
//            store key for key, print the result, and delete the scratch store. Run it before a study goes live, and after
//            any change to backup.mjs.
//
// Exit status: 0 when done (and, for a drill, when the restored copy matches), 1 on a mismatch or error.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { blobsStore, deleteKeys } from '../../netlify/lib/lab/store.mjs';
import { restoreFromMirror, compareWithMirror, REGISTRY_PREFIXES } from '../../netlify/lib/lab/backup.mjs';
import { BUILT_IN } from '../../netlify/lib/lab/registry.mjs';

const { values: a } = parseArgs({ options: { study: { type: 'string' }, registry: { type: 'boolean' }, to: { type: 'string' }, apply: { type: 'boolean' },
  overwrite: { type: 'boolean' }, drill: { type: 'boolean' }, local: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
if (a.help || (!a.study && !a.registry)) { console.log('Usage: node scripts/lab/restore.mjs --study <id> | --registry [--to <store>] [--apply] [--overwrite] [--drill] [--local <folder>]'); process.exit(a.help ? 0 : 1); }

async function storeFactory() {
  if (a.local) { const { fileBlobs } = await import('./filestore.mjs'); return fileBlobs(resolve(a.local)); }
  const siteID = process.env.NETLIFY_SITE_ID, token = process.env.NETLIFY_AUTH_TOKEN;
  if (!siteID || !token) { console.error('Set NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN, or use --local <folder>.'); process.exit(1); }
  const { getStore } = await import('@netlify/blobs');
  return opts => getStore({ ...opts, siteID, token });
}

const getStore = await storeFactory();
const registry = blobsStore(getStore, 'lab-registry');
let live, mirror, prefixes;
if (a.registry) {
  live = 'lab-registry'; mirror = 'lab-registry-backup'; prefixes = REGISTRY_PREFIXES;
} else {
  const s = BUILT_IN[a.study] || await registry.get(`studies/${a.study}`);
  if (!s) { console.error(`No study "${a.study}" in the registry.`); process.exit(1); }
  live = s.storeName || `lab-${a.study}`; mirror = s.backupName || `lab-${a.study}-backup`;
}
const backup = blobsStore(getStore, mirror);
const report = (label, r) => console.log(`${label}: ${JSON.stringify(r, null, 1)}`);

if (a.drill) {
  const scratch = `${live}-drill-${Date.now().toString(36)}`, target = blobsStore(getStore, scratch);
  let r, next = '';
  do { r = await restoreFromMirror(backup, target, { dryRun: false, after: next }); next = r.next; } while (!r.done);
  const cmp = await compareWithMirror(blobsStore(getStore, live), backup, prefixes ? { prefixes } : undefined);
  const back = await compareWithMirror(target, backup, prefixes ? { prefixes } : undefined);
  report('restored into scratch store ' + scratch, { copied: r.copied, total: r.total });
  report('live store vs mirror (records added or changed since the last backup show here)', { checked: cmp.checked, missing: cmp.missing.length, differing: cmp.differing.length, onlyInMirror: cmp.onlyInMirror.length, examples: [...cmp.missing, ...cmp.differing].slice(0, 10) });
  report('restored copy vs mirror (must match)', { checked: back.checked, missing: back.missing.length, differing: back.differing.length, ok: back.ok });
  await deleteKeys(target, await target.list(''));
  console.log(back.ok && back.checked > 0 ? 'DRILL PASSED: the mirror restores to an identical copy.' : 'DRILL FAILED: see above.');
  process.exit(back.ok && back.checked > 0 ? 0 : 1);
}

const target = blobsStore(getStore, a.to || live);
let r, next = '', total = { copied: 0, same: 0, skipped: 0, conflicts: [] };
do {
  r = await restoreFromMirror(backup, target, { dryRun: !a.apply, overwrite: !!a.overwrite, after: next });
  total.copied += r.copied; total.same += r.same; total.skipped += r.skipped; total.conflicts.push(...r.conflicts); next = r.next;
} while (!r.done);
report(`${a.apply ? 'RESTORED' : 'DRY RUN (nothing written; add --apply)'} ${mirror} -> ${a.to || live}`, { ...total, conflicts: total.conflicts.slice(0, 20), total: r.total });
if (total.skipped && !a.overwrite) console.log(`${total.skipped} keys already exist with different values and were kept. Check them, then add --overwrite only if the backup copy is the right one.`);
