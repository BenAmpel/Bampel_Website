// CCAIR Behavioral Lab: backups, for every study.
// An hourly scheduled function mirrors each study's store into its backup store (keys "m/{original key}").
// Answers are write-once, so each run copies only keys the mirror doesn't have yet; records that can
// change (participants, content, team, meta) are re-copied after them. Each run stops after a time
// budget and the next run continues. Deleting a participant also removes them from the mirror.
// The admin page's "Download complete backup" gives an off-Netlify copy for GSU-approved storage.
import { deleteKeys } from './store.mjs';

const MUTABLE = [/^participants\//, /^content\/current$/, /^meta\//, /^admins\//];
export const PREFIXES = ['participants/', 'consent/', 'plans/', 'started/', 'done/', 'views/', 'data/', 'raw/', 'contact/', 'cond/', 'cond-test/', 'content/', 'admins/', 'audit/', 'meta/', 'g/', 'calls/', 'callbacks/', 'files/', 'chats/', 'chatstt/', 'chattts/', 'chaterr/', 'chatopen/', 'screenout/', 'lock/'];   // participant audio (audio/) is never copied: it is deleted on the IRB's schedule
const STATE = 'state/backup';
// Written once, then rewritten while (or just after) the participant's session runs: data-quality counts, which grow, and
// conversations, which are sealed once the item is stored. A copy made in between is out of date, and for a conversation it
// is readable, so these are copied again for participants active since shortly before the last complete run (at most two days
// back). The time is read from key names already listed (started/, views/, done/). They go last, so they never hold up new
// answers or participant records in a large study that is still catching up.
const REWRITTEN = /^(?:data\/([^/]+)\/s\d+\/dq$|(?:chats|chatstt|calls)\/([^/]+)\/)/;
const RECENT_MS = 2 * 86400000, MARGIN_MS = 6 * 3600000;   // the margin covers an item that stays open for hours
const recentCodes = (keys, since) => new Set(keys.map(k => k.match(/^(?:started|views|done)\/([^/]+)\/.*?(\d{12,})(?:-[0-9a-z]+)?$/)).filter(m => m && Number(m[2]) > since).map(m => m[1]));

// The lab registry (researcher accounts with their password hashes and authenticator secrets, the studies list, the account activity log) is
// mirrored the same way into 'lab-registry-backup'. Not copied: the session secret, links, sign-in counters, and revocation keys, which are
// disposable (people sign in again after a restore). The recovery key is copied: without it recovery codes could not be checked.
export const REGISTRY_PREFIXES = ['accounts/', 'studies/', 'audit/', 'meta/recovery-key'];
export const REGISTRY_MUTABLE = [/^accounts\//, /^studies\//, /^meta\//];

// One run: list both stores, copy what the mirror lacks, then refresh the records that can change.
// Listing a large study can take longer than its whole budget, so copying always gets at least MIN_COPY_MS (or the
// budget, if smaller): every run makes progress. Keys the mirror has never had go first, so refreshing thousands of
// participant records cannot crowd out new answers. The mirror is listed prefix by prefix, in parallel (pages within one prefix load
// one after another), and only once. A record that fails to copy stays pending and does not stop the others.
const MIN_COPY_MS = 1500;
const COPY_AT_ONCE = 60;
export async function runBackup(main, backup, { budgetMs = 20000, now = Date.now(), prefixes = PREFIXES, mutable = MUTABLE } = {}) {
  const t0 = Date.now();
  const [mainKeys, mirrorKeys] = await Promise.all([main, backup].map(async (store, i) =>
    (await Promise.all(prefixes.map(p => store.list((i ? 'm/' : '') + p)))).flat()));
  const have = new Set(mirrorKeys.map(k => k.slice(2)));
  const prev = (await backup.get(STATE)) || {};
  const recent = recentCodes(mainKeys, Math.max(now - RECENT_MS, (prev.lastCompleteAt || 0) - MARGIN_MS)), again = k => { const m = k.match(REWRITTEN); return !!m && recent.has(m[1] || m[2]); };
  const todo = mainKeys.filter(k => !have.has(k)).concat(mainKeys.filter(k => have.has(k) && mutable.some(re => re.test(k))), mainKeys.filter(k => have.has(k) && again(k)));
  const stopAt = Math.max(t0 + budgetMs, Date.now() + Math.min(budgetMs, MIN_COPY_MS));
  let next = 0, copied = 0, failed = 0, gone = 0;
  const worker = async () => {
    while (next < todo.length && Date.now() < stopAt) {
      const k = todo[next++];
      try {
        const v = await main.get(k);
        if (v == null) { gone++; continue; }   // deleted since it was listed; if it was not, the next run lists and copies it
        await backup.set('m/' + k, v); have.add(k);
        copied++;
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(COPY_AT_ONCE, todo.length) }, worker));
  const done = copied + gone === todo.length;
  const state = { lastRunAt: now, complete: done, copied, pending: todo.length - copied - gone, failed, gone, keysInStudy: mainKeys.length, keysInMirror: have.size, ms: Date.now() - t0 };
  await backup.set(STATE, { ...prev, ...state, lastCompleteAt: done ? now : prev.lastCompleteAt || null });
  return state;
}

// Backs up every study before the deadline (ms since the epoch). Smallest first (by the last run's count), each with an
// equal share of the time that is left, so what the small studies do not use goes to the large ones. A study that fails is
// reported and the rest still run.
export async function backupStudies(studies, { studyStore, backupFor, deadline, now = Date.now(), report = () => {} }) {
  const sized = await Promise.all(studies.filter(s => !s.deletingAt).map(async s =>   // being deleted permanently (registry.mjs, deleteStudy): copying it again would undo that
    ({ s, size: (await backupStatus(backupFor(s)).catch(() => ({}))).keysInStudy || 0 })));
  sized.sort((a, b) => a.size - b.size);
  for (let i = 0; i < sized.length; i++) {
    const { s } = sized[i];
    const budgetMs = Math.max(MIN_COPY_MS, Math.floor((deadline - Date.now()) / (sized.length - i)));
    try { report(s, await runBackup(studyStore(s), backupFor(s), { budgetMs, now })); }
    catch (e) { report(s, { error: (e && e.name) || 'error' }); }
  }
}

export async function backupStatus(backup) {
  return (await backup.get(STATE)) || { lastRunAt: null, lastCompleteAt: null };
}

// Removes a participant from the mirror (a withdrawal or test cleanup must not leave copies behind).
export async function purgeParticipant(backup, code, condition, extraKeys = []) {
  const keys = (await Promise.all(['data', 'raw', 'plans', 'started', 'done', 'views', 'g/p'].map(p => backup.list(`m/${p}/${code}/`)))).flat()
    .concat([`m/participants/${code}`, `m/contact/${code}`, `m/consent/${code}`, `m/screenout/${code}`, `m/cond/${condition}/${code}`, `m/cond-test/${condition}/${code}`]).concat(extraKeys.map(k => 'm/' + k));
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
