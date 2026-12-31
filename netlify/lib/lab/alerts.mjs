// Alerts to the lab owner when something needs attention, checked by the hourly backup function (lab-backup.mjs).
// Before this, a failed backup or a run of server errors was a console line nobody read.
//
// Settings (Netlify environment variables):
//   LAB_ALERT_EMAIL     one or more addresses, separated by commas; sent through the lab's email (mail.mjs)
//   LAB_ALERT_WEBHOOK   optional https address that receives {"text": "..."} as JSON (a Slack or Teams incoming webhook)
// With neither, nothing is sent and the checks only write their findings to the function log.
//
// What is checked, every hour:
//   api-errors        the API answered "server_error" (HTTP 500) in the last hour (router.mjs records each one, see recordError)
//   backup:{id}       a listed study's backup has not completed for BACKUP_STALE_MS
//   selftest:{id}     a listed study's last self-test failed
//   download:{id}     a listed study with participants has no off-Netlify backup download in DOWNLOAD_STALE_MS
// Each alert has a key and is sent at most once per THROTTLE_MS (the download reminder once a week), so a problem that
// lasts all day sends one message, not 24. Alerts never contain participant data: study IDs, counts and times only.
import { randomBytes } from 'node:crypto';
import { setNew } from './store.mjs';
import { sendMail, mailConfigured } from './mail.mjs';
import { audit } from './admin.mjs';

export const THROTTLE_MS = 6 * 3600000;
export const BACKUP_STALE_MS = 3 * 3600000;
export const DOWNLOAD_STALE_MS = 7 * 86400000;
export const ERROR_WINDOW_MS = 3600000;
const ERROR_KEEP_MS = 7 * 86400000;
const SYSTEM = { name: 'lab alerts', role: 'system' };

export function alertTargets(env = {}) {
  const emails = String(env.LAB_ALERT_EMAIL || '').split(',').map(x => x.trim()).filter(x => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x));
  const hook = String(env.LAB_ALERT_WEBHOOK || '').trim();
  return { emails: mailConfigured(env) ? emails : [], webhook: /^https:\/\/[^\s]+$/.test(hook) ? hook : '' };
}

// Router: one write-once key per server error, with the study, the route and the error's class (never its message or the
// request body, which could hold participant data). Old keys are removed by the hourly check.
export async function recordError(registry, { study, route, err }, now = Date.now()) {
  try {
    await setNew(registry, `errors/${String(now).padStart(15, '0')}-${randomBytes(3).toString('hex')}`,
      { at: now, study: String(study || '').slice(0, 40), route: String(route || '').replace(/[^A-Za-z0-9/_.-]/g, '').slice(0, 60), name: String((err && err.name) || 'Error').slice(0, 40) });
  } catch { /* recording an error must never cause another */ }
}

// The problems to report now. backupFor and studyStore give a study's backup store and its own store.
export async function healthCheck({ registry, studies, backupFor, studyStore, now = Date.now() }) {
  const problems = [];
  const errKeys = await registry.list('errors/');
  const at = k => Number(k.slice(7, 22));
  const old = errKeys.filter(k => !(at(k) >= now - ERROR_KEEP_MS));
  for (const k of old) await registry.delete(k);
  const recent = errKeys.filter(k => at(k) >= now - ERROR_WINDOW_MS);
  if (recent.length) {
    const vals = (await Promise.all(recent.slice(-200).map(k => registry.get(k)))).filter(Boolean);
    const by = {};
    for (const v of vals) { const w = `${v.study || '?'} ${v.route || '?'}`; by[w] = (by[w] || 0) + 1; }
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, n]) => `  ${n} x ${w}`).join('\n');
    problems.push({ key: 'api-errors', subject: `Lab: ${recent.length} server error${recent.length === 1 ? '' : 's'} in the last hour`,
      text: `The lab API answered "server_error" ${recent.length} time${recent.length === 1 ? '' : 's'} in the last hour. By study and route:\n${top}\n\nThe Netlify function log (lab-api) has the details.` });
  }
  for (const s of studies) {
    if (!s.listed || s.archived || s.deletingAt) continue;
    const bk = (await backupFor(s).get('state/backup')) || {};
    const lastOk = bk.lastCompleteAt || 0;
    if (now - lastOk > BACKUP_STALE_MS) {
      problems.push({ key: `backup:${s.id}`, subject: `Lab: backup of "${s.id}" has not completed`,
        text: `The hourly backup of the listed study "${s.id}" last completed ${lastOk ? new Date(lastOk).toISOString() : 'never'}${bk.lastRunAt ? ` (last tried ${new Date(bk.lastRunAt).toISOString()}, ${bk.pending || 0} records waiting)` : ''}. Open the study's More, then Backups & sharing, and choose "Run backup now". If it keeps failing, check the lab-backup function log on Netlify.` });
    }
    const store = studyStore(s);
    const st = await store.get('meta/last-selftest');
    if (st && Number(st.failed) > 0) {
      problems.push({ key: `selftest:${s.id}`, subject: `Lab: self-test failed for "${s.id}"`,
        text: `The last self-test of the listed study "${s.id}" (${new Date(st.at).toISOString()}, by ${st.by || 'unknown'}) had ${st.failed} failing check${st.failed === 1 ? '' : 's'}. Run it again from the study's Testing tools and fix what it reports before more people take part.` });
    }
    const people = (await store.list('participants/')).length;
    if (people) {
      const dl = await store.get('meta/last-download');
      if (!dl || now - dl.at > DOWNLOAD_STALE_MS) {
        problems.push({ key: `download:${s.id}`, throttleMs: DOWNLOAD_STALE_MS, subject: `Lab: download a backup of "${s.id}"`,
          text: `The listed study "${s.id}" has ${people} participant record${people === 1 ? '' : 's'}, and ${dl ? `its last complete backup download was ${new Date(dl.at).toISOString()}` : 'no complete backup has been downloaded yet'}. The hourly backup stays on Netlify, so keep a weekly copy elsewhere: open More, then Backups & sharing, choose "Download complete backup", and save it to GSU-approved storage.` });
      }
    }
  }
  return problems;
}

// Sends one alert unless the same key was sent within its throttle window. Returns { sent, via } or { sent: false, reason }.
export async function sendAlert(env, registry, { key, subject, text, throttleMs = THROTTLE_MS }, { now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const t = alertTargets(env);
  if (!t.emails.length && !t.webhook) return { sent: false, reason: 'no_target' };
  const stateKey = `alerts/state/${key.replace(/[^A-Za-z0-9:_-]/g, '_')}`;
  const prev = await registry.get(stateKey);
  if (prev && now - prev.lastSentAt < throttleMs) return { sent: false, reason: 'throttled' };
  const via = [];
  for (const to of t.emails) { const r = await sendMail(env, { to, subject, text }, fetchImpl); if (r.ok) via.push('email'); }
  if (t.webhook && typeof fetchImpl === 'function') {
    try {
      const r = await fetchImpl(t.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${subject}\n${text}` }), signal: AbortSignal.timeout(8000) });
      if (r.ok) via.push('webhook');
    } catch { /* reported below as not sent */ }
  }
  if (!via.length) return { sent: false, reason: 'send_failed' };
  await registry.set(stateKey, { lastSentAt: now, subject });
  await audit(registry, SYSTEM, 'alert.sent', `${subject} (${[...new Set(via)].join(', ')})`, now);
  return { sent: true, via: [...new Set(via)] };
}

// The hourly run: check, then send what is due. Returns what it found, for the function log.
export async function runAlerts(ctx, env, { now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const problems = await healthCheck({ ...ctx, now });
  const results = [];
  for (const p of problems) results.push({ key: p.key, ...(await sendAlert(env, ctx.registry, p, { now, fetchImpl })) });
  return results;
}
