// CCAIR Behavioral Lab: backups, for every study.
// An hourly scheduled function mirrors each study's store into its backup store (keys "m/{original key}").
// Answers are write-once, so each run copies only keys the mirror doesn't have yet; records that can
// change (participants, content, team, meta) are re-copied every run. Each run stops after a time
// budget and the next run continues. Deleting a participant also removes them from the mirror.
// The admin page's "Download complete backup" gives an off-Netlify copy for GSU-approved storage.
import { deleteKeys } from './store.mjs';

const MUTABLE = [/^participants\//, /^content\/current$/, /^meta\//, /^admins\//];
export const PREFIXES = ['participants/', 'consent/', 'plans/', 'started/', 'done/', 'views/', 'data/', 'raw/', 'contact/', 'cond/', 'cond-test/', 'content/', 'admins/', 'audit/', 'meta/', 'g/', 'calls/', 'callbacks/', 'files/', 'chats/', 'chatstt/', 'chattts/', 'chaterr/', 'chatopen/'];   // participant audio (audio/) is never copied: it is deleted on the IRB's schedule
const STATE = 'state/backup';

// The lab registry (researcher accounts with their password hashes and authenticator secrets, the studies list, the account activity log) is
// mirrored the same way into 'lab-registry-backup'. Not copied: the session secret, links, sign-in counters, and revocation keys, which are
// disposable (people sign in again after a restore). The recovery key is copied: without it recovery codes could not be checked.
export const REGISTRY_PREFIXES = ['accounts/', 'studies/', 'audit/', 'meta/recovery-key'];
export const REGISTRY_MUTABLE = [/^accounts\//, /^studies\//, /^meta\//];

export async function runBackup(main, backup, { budgetMs = 20000, now = Date.now(), prefixes = PREFIXES, mutable = MUTABLE } = {}) {
  const t0 = Date.now();
  const mainKeys = (await Promise.all(prefixes.map(p => main.list(p)))).flat();
  const have = new Set((await backup.list('m/')).map(k => k.slice(2)));
  const todo = mainKeys.filter(k => !have.has(k) || mutable.some(re => re.test(k)));
  let copied = 0, done = true;
  for (let i = 0; i < todo.length; i += 25) {
    if (Date.now() - t0 > budgetMs) { done = false; break; }
    const batch = todo.slice(i, i + 25);
    const vals = await Promise.all(batch.map(k => main.get(k)));
    await Promise.all(batch.map((k, j) => vals[j] != null ? backup.set('m/' + k, vals[j]) : null));
    copied += batch.length;
  }
  const state = { lastRunAt: now, complete: done, copied, pending: todo.length - copied, keysInStudy: mainKeys.length, keysInMirror: (await backup.list('m/')).length, ms: Date.now() - t0 };
  const prev = (await backup.get(STATE)) || {};
  await backup.set(STATE, { ...prev, ...state, lastCompleteAt: done ? now : prev.lastCompleteAt || null });
  return state;
}

export async function backupStatus(backup) {
  return (await backup.get(STATE)) || { lastRunAt: null, lastCompleteAt: null };
}

// Removes a participant from the mirror (a withdrawal or test cleanup must not leave copies behind).
export async function purgeParticipant(backup, code, condition, extraKeys = []) {
  const keys = (await Promise.all(['data', 'raw', 'plans', 'started', 'done', 'views', 'g/p'].map(p => backup.list(`m/${p}/${code}/`)))).flat()
    .concat([`m/participants/${code}`, `m/contact/${code}`, `m/consent/${code}`, `m/cond/${condition}/${code}`, `m/cond-test/${condition}/${code}`]).concat(extraKeys.map(k => 'm/' + k));
  await deleteKeys(backup, keys);
  return keys.length;
}

// ---------- restore ----------
// Copies a mirror back into a store, key for key (m/{key} becomes {key}). Used by scripts/lab/restore.mjs, which restores
// into an empty store, or into the study's own store when it lost records. Keys already in the target are left alone
// unless overwrite is set; a differing value is listed as a conflict, so a restore never silently replaces newer data.
// dryRun (the default) reads and compares only. Not restorable: participant audio (never mirrored, see PREFIXES), and the
// registry's sign-in counters, links and session secret (disposable: people sign in again).
export async function restoreFromMirror(backup, target, { dryRun = true, overwrite = false, budgetMs = Infinity, after = '' } = {}) {
  const t0 = Date.now();
  const keys = (await backup.list('m/')).sort().filter(k => k > after);
  let copied = 0, same = 0, skipped = 0, last = after, done = true;
  const conflicts = [];
  for (let i = 0; i < keys.length; i += 25) {
    if (Date.now() - t0 > budgetMs) { done = false; break; }
    const batch = keys.slice(i, i + 25);
    const [src, dst] = await Promise.all([Promise.all(batch.map(k => backup.get(k))), Promise.all(batch.map(k => target.get(k.slice(2))))]);
    for (let j = 0; j < batch.length; j++) {
      const key = batch[j].slice(2);
      if (src[j] == null) continue;
      if (dst[j] != null) {
        if (JSON.stringify(dst[j]) === JSON.stringify(src[j])) { same++; continue; }
        if (!overwrite) { skipped++; if (conflicts.length < 20) conflicts.push(key); continue; }
      }
      if (!dryRun) await target.set(key, src[j]);
      copied++;
    }
    last = batch[batch.length - 1];
  }
  return { dryRun, total: keys.length, copied, same, skipped, conflicts, done, next: done ? null : last };
}

// Checks a store against its mirror: keys the mirror lacks, keys whose values differ, and keys only in the mirror (for
// example records deleted since the last backup). The restore drill runs it after restoring into an empty store.
export async function compareWithMirror(main, backup, { prefixes = PREFIXES } = {}) {
  const mainKeys = (await Promise.all(prefixes.map(p => main.list(p)))).flat().sort();
  const mirror = new Set((await backup.list('m/')).map(k => k.slice(2)));
  const missing = [], differing = [];
  for (let i = 0; i < mainKeys.length; i += 25) {
    const batch = mainKeys.slice(i, i + 25);
    const [a, b] = await Promise.all([Promise.all(batch.map(k => main.get(k))), Promise.all(batch.map(k => (mirror.has(k) ? backup.get('m/' + k) : null)))]);
    batch.forEach((k, j) => { if (!mirror.has(k)) missing.push(k); else if (JSON.stringify(a[j]) !== JSON.stringify(b[j])) differing.push(k); });
  }
  const inMain = new Set(mainKeys);
  const onlyInMirror = [...mirror].filter(k => !inMain.has(k) && prefixes.some(p => k.startsWith(p)));
  return { checked: mainKeys.length, missing, differing, onlyInMirror, ok: !missing.length && !differing.length };
}
