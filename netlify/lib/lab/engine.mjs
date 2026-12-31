// CCAIR Behavioral Lab: the study engine shared by every study.
// Every function takes S = { store, type, study }: the study's Blobs store, its study type
// (netlify/lib/lab/types/*.mjs), and its registry entry (netlify/lib/lab/registry.mjs).
//
// Key schema (per study store)
//   participants/{id}            condition, flags, consent time, last seen (rarely changes)
//   consent/{id}                 write-once consent record
//   plans/{id}/s{n}              the session plan, written once when the session starts
//   started/{id}/s{n}-{time}     session start      done/{id}/s{n}-{time}   session completion
//   views/{id}/s{n}/t{i}/{time}  each time a trial screen was shown
//   data/{id}/s{n}/t{i}          one trial (answers, evidence, trace features; no raw events)
//   raw/{id}/s{n}/t{i}           raw TraceLab events for that trial
//   data/{id}/s{n}/practice | survey-pre | survey-post
//   contact/{id}                 the email or panel ID (extra credit and bonuses only; never in research exports; sealed when
//                                the study has a key, seal.mjs)
//   cond/{condition}/{id}, cond-test/{condition}/{id}   assignment counts (minimization)
//   screenout/{id}               write-once: the participant was screened out (reason, time)
//   meta/pepper, content/*, admins/*, audit/*, selftest/*
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { setNew, update, getMany, inBatches, deleteKeys } from './store.mjs';
import { prepareRaw, redactEvents, fieldRules, checkRaw, rawStatus } from './rawlog.mjs';
export { keepRaw } from './rawlog.mjs';
import { getPepper } from './atrest.mjs';
import { getContent, itemsFor, domainAllowed } from './content.mjs';
import { resolve as resolveLogic, publicQuestions } from './logic.mjs';
import { asrHealthy } from './asr.mjs';
import { ttsHealthy } from './tts.mjs';
import { recordPanelMeta } from './recruit.mjs';
import { randomizeQuestions, orderColumns } from './order.mjs';
import { quotaState } from './quota.mjs';
import { cleanFullscreen } from './envcheck.mjs';
import { activeMeasures, captureSurvey, captureTrial, consentedMeasures, surveyMeasures, trialMeasures } from './measures.mjs';
import { chooseRow, applyRow, markerKey, latinColumns } from './latin.mjs';
import { EXTRA_TYPES, cleanExtra } from './questiontypes.mjs';
import { failureCount, recordFailure } from './limits.mjs';
import { sealerFor, sensitiveEmbedded, isSealed, sealInfo } from './seal.mjs';

export const TOKEN_HOURS = 12;
const DEFAULT_GAP = 6;
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

// Codes come from the system's secure random source; a test that injects its own rand gets that instead (same draws).
export function newCode(prefix = 'VC', rand = Math.random) {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[rand === Math.random ? randomInt(CODE_ALPHABET.length) : Math.floor(rand() * CODE_ALPHABET.length)];
  return `${prefix}-${s.slice(0, 4)}-${s.slice(4)}`;
}
export function normalizeCode(c) {
  const m = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^([A-Z]{2})([A-Z0-9]{4})([A-Z0-9]{4})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}
const CODE_RE = /^[A-Z]{2}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

// ---------- identity ----------
// Students sign in with their email (no password; the first sign-in asks them to confirm it). The study
// ID is a keyed hash of the email; the key ("pepper") lives in the study's store. Without LAB_DATA_KEY it is stored
// readable, so anyone who can read the store (or a backup) can re-identify participants. With LAB_DATA_KEY set (atrest.mjs)
// it is stored encrypted, so a copy of the store or a backup does not reveal it; whoever holds both the store and that key
// still can. The email is stored only under contact/{id}.

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
export const PID_RE = /^P-[0-9a-f]{16}$/;
export function normalizeEmail(e) { return String(e || '').trim().toLowerCase(); }
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();
export function pidFor(pepper, email) { return 'P-' + hmac(pepper, 'email|' + normalizeEmail(email)).toString('hex').slice(0, 16); }

async function issueToken(store, pid, now) {
  const pepper = await getPepper(store, true), exp = now + TOKEN_HOURS * 3600000;
  return `${pid}.${exp}.${hmac(pepper, `tok|${pid}|${exp}`).toString('base64url')}`;
}
export async function verifyToken(S, token, now = Date.now()) {
  const [pid, exp, sig] = String(token || '').split('.');
  if (!pid || !exp || !sig || !(Number(exp) > now)) return null;
  const pepper = await getPepper(S.store);
  if (!pepper) return null;
  const want = Buffer.from(hmac(pepper, `tok|${pid}|${exp}`).toString('base64url')), got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? pid : null;
}

// ---------- randomization ----------
export function seeded(str) {
  let h = 2166136261;
  for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return function () {
    h += 0x6D2B79F5; let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- keys ----------
const pKey = id => `participants/${id}`;
const contactKey = id => `contact/${id}`;
const planKey = (id, n) => `plans/${id}/s${n}`;

export async function loadParticipant(S, raw) {
  if (PID_RE.test(String(raw || ''))) return await S.store.get(pKey(raw));
  const code = normalizeCode(raw);
  return CODE_RE.test(code) ? await S.store.get(pKey(code)) : null;
}

// ---------- real sign-ups (the admin page's Draft / Live line) ----------
// A real sign-up: not a test participant, and has consented or finished a session (a done/<code>/ key, or the older
// single-record format's completed array, read the same way as progressOf). The Edit study page's started count
// (admin.js A.started) applies this rule to the Participants list. Not the structure lock (any non-test record,
// content.hasRealParticipant) and not the Participants "Real" filter (not a test).
export const isRealSignup = (p, doneCodes) => !!p && !p.test &&
  (!!p.consentedAt || doneCodes.has(p.code) || (Array.isArray(p.completed) && p.completed.length > 0));

// Whether the study has at least one real sign-up. Stops at the first one; no progress is computed.
export async function hasRealSignup(S) {
  const doneCodes = new Set();
  for (const k of await S.store.list('done/')) { const m = k.match(/^done\/([^/]+)\/s\d+-\d+$/); if (m) doneCodes.add(m[1]); }
  const keys = await S.store.list('participants/');
  for (let i = 0; i < keys.length; i += 40) if ((await getMany(S.store, keys.slice(i, i + 40))).some(([, p]) => isRealSignup(p, doneCodes))) return true;
  return false;
}

// ---------- progress (read back from write-once keys) ----------
// known: the participant's data/, done/ and started/ keys when the caller has already listed them (exports, the
// Participants list), so they are not listed again per participant.
export async function progressOf(S, p, known = {}) {
  const st = S.store;
  const [dataKeys, doneKeys, startKeys] = await Promise.all([known.dataKeys || st.list(`data/${p.code}/`), known.doneKeys || st.list(`done/${p.code}/`), known.startKeys || st.list(`started/${p.code}/`)]);
  const sessions = {};
  const at = n => sessions[n] || (sessions[n] = { trialsDone: [], practiceDone: false, preSurveyDone: false, postDone: false, startedAt: null, completedAt: null });
  for (const k of dataKeys) {
    const m = k.match(/\/s(\d+)\/(?:t(\d+)|(practice|survey-pre|survey-post))$/);
    if (!m) continue;
    const s = at(+m[1]);
    if (m[2] != null) s.trialsDone.push(+m[2]);
    else if (m[3] === 'practice') s.practiceDone = true;
    else if (m[3] === 'survey-pre') s.preSurveyDone = true;
    else s.postDone = true;
  }
  for (const k of startKeys) { const m = k.match(/\/s(\d+)-(\d+)$/); if (m) { const s = at(+m[1]); s.startedAt = Math.min(s.startedAt ?? Infinity, +m[2]); } }
  for (const k of doneKeys) { const m = k.match(/\/s(\d+)-(\d+)$/); if (m) { const s = at(+m[1]); if (s.completedAt == null || +m[2] < s.completedAt) s.completedAt = +m[2]; } }
  const completed = Object.entries(sessions).filter(([, s]) => s.completedAt != null).map(([n, s]) => ({ session: +n, completedAt: s.completedAt }));
  // Records written by the earlier single-record format (verification study, before October 2026).
  if (!completed.length && Array.isArray(p.completed)) completed.push(...p.completed);
  for (const [n, s] of Object.entries(p.sessions || {})) { const t = at(+n); t.startedAt = t.startedAt ?? s.startedAt ?? null; if (!t.trialsDone.length && s.trialsDone) t.trialsDone = s.trialsDone.slice(); }
  completed.sort((a, b) => a.session - b.session);
  return { sessions, completed };
}

// Sessions for this participant: fixed when they start session 1 (adding sessions later doesn't
// un-finish anyone; removing sessions never strands one in progress).
export function totalFor(S, p, c, prog) {
  const nS = S.type.sessionCount(c);
  let total = Math.min(p.totalSessions ?? nS, nS);
  const next = (prog?.completed || []).length + 1, cur = prog?.sessions?.[next];
  if (next > total && cur?.startedAt && !cur.completedAt) total = next;
  return total;
}
export function status(p, now, total, completed) {
  if (p.screenedOut) return { finished: true, screenedOut: true, completed: completed.length, total };
  if (p.returnedAt) return { finished: true, returned: true, completed: completed.length, total };   // chose to stop (recruit.mjs)
  const next = completed.length + 1;
  if (next > total) return { finished: true, completed: completed.length, total };
  const last = completed[completed.length - 1];
  const availableAt = last ? last.completedAt + (p.gapDays ?? DEFAULT_GAP) * 86400000 : p.createdAt;
  return { finished: false, completed: completed.length, total, nextSession: next, availableAt, available: now >= availableAt };
}
async function statusOf(S, p, now, c, prog) {
  c = c || await getContent(S.store, S.type); prog = prog || await progressOf(S, p);
  return status(p, now, totalFor(S, p, c, prog), prog.completed);
}
async function getPlan(S, p, n) { return p.sessions?.[n]?.plan || await S.store.get(planKey(p.code, n)); }

// ---------- validation of survey answers ----------
// ctx (optional): { condition, embedded } for display logic. A question hidden by its displayIf loses its
// answer (the browser clears it too), and later questions that depend on it see it as unanswered.
// Descriptive text (type "info") never has an answer.
export function cleanAnswers(d, items, ctx = {}) {
  d = d && typeof d === 'object' ? d : {};
  let out = {};
  for (const it of items) {
    if (it.type === 'info') continue;
    const v = Object.hasOwn(d, it.id) ? d[it.id] : undefined;   // own properties only (never "constructor" or "__proto__")
    if (EXTRA_TYPES.includes(it.type)) { for (const [k, x] of cleanExtra(it, v, d)) out[k] = x; continue; }   // slider, rank, matrix (rows are their own variables)
    if (v == null || v === '') continue;
    if (it.type === 'scale') { const n = Number(v), lo = Number.isInteger(it.start) ? it.start : 1; if (Number.isInteger(n) && n >= lo && n <= lo + it.n - 1) out[it.id] = String(n); }
    else if (it.type === 'confidence') { const n = Number(v); if (Number.isFinite(n) && n >= 0 && n <= 100) out[it.id] = String(Math.round(n)); }
    else if (it.type === 'choice' || it.type === 'select') { if (it.options.some(o => o.value === v)) out[it.id] = v; }
    // An open number is kept exactly as entered (no range check): an impossible age or a count of 5,000 surveys is data.
    else if (it.type === 'number') { const t = String(v).trim().replace(/,/g, ''), n = Number(t); if (t !== '' && Number.isFinite(n) && Math.abs(n) < 1e12) out[it.id] = t; }
    else if (it.type === 'multi') { const vals = (Array.isArray(v) ? v : [v]).filter(x => it.options.some(o => o.value === x)); if (vals.length) out[it.id] = [...new Set(vals)]; }
    else if (isSealed(v)) { if (ctx.seal && ctx.seal.accepts(v)) out[it.id] = v; }   // sealed in the browser: kept whole, if it is this study's
    else out[it.id] = String(v).slice(0, 4000);
  }
  if (items.some(it => it.displayIf)) out = resolveLogic(items, out, { ed: ctx.embedded, condition: ctx.condition }).answers;
  // Free text the browser did not seal is sealed here (seal.mjs), and counted, so a study that requires browser sealing can refuse it.
  if (ctx.seal) for (const it of items) if (it.type === 'text' && typeof out[it.id] === 'string' && out[it.id] !== '') {
    if (!isSealed(out[it.id])) ctx.seal.plainText = (ctx.seal.plainText || 0) + 1;
    out[it.id] = ctx.seal(out[it.id]);
  }
  return out;
}

// Embedded data for a session: URL parameters the browser sent (only names declared in the content, cleaned
// and capped) and constants from the content. Never used for sign-in or identity. With a sealer, fields that identify a
// person (a panel ID, an email; seal.mjs, sensitiveEmbedded) are sealed before the plan is stored.
export function resolveEmbedded(defs, sent, { seal = null, panelParam = '' } = {}) {
  const out = {}, src = sent && typeof sent === 'object' ? sent : {};
  for (const d of defs || []) {
    if (d.source === 'value') out[d.name] = String(d.value ?? '').slice(0, 300);
    else if (seal && sensitiveEmbedded(d, panelParam) && isSealed(src[d.name])) out[d.name] = seal.accepts(src[d.name], 2000) ? src[d.name] : '';   // sealed in the browser
    else { const v = src[d.name]; out[d.name] = typeof v === 'string' && !isSealed(v) ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) : ''; }
    if (seal && sensitiveEmbedded(d, panelParam)) out[d.name] = seal(out[d.name]);
  }
  return out;
}

// The participant's own panel ID, sent back by their tab for the redirect when the stored copy is sealed: accepted only if
// it hashes to this participant's study ID, so a tab can never put someone else's ID in the address.
export async function panelIdFor(S, code, sent) {
  const id = String(sent || '').trim();
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return '';
  const pepper = await getPepper(S.store);
  return pepper && 'P-' + hmac(pepper, 'panel|' + id).toString('hex').slice(0, 16) === code ? id : '';
}

// ---------- participant routes ----------

// Study access code (enrollment.passcode): a short shared word that every new sign-in must give, for a demo or pilot
// shared by link. It is a light gate, not an account password: compared without case or outer spaces, never sent to
// browsers (publicContent sends only that one is set), and wrong guesses for the whole study are capped per window.
export const PASSCODE_WINDOW_MS = 15 * 60000;
export const PASSCODE_FAIL_LIMIT = 30;
const codeNorm = v => String(v == null ? '' : v).trim().toLowerCase().slice(0, 64);
export function accessCodeMatches(sent, want) {
  // Fixed-length buffers (normalized values are at most 64 chars, so 256 bytes fits any UTF-8) for a constant-time compare.
  const pad = v => { const b = Buffer.alloc(256); b.write(codeNorm(v), 'utf8'); return b; };
  const x = codeNorm(sent), y = codeNorm(want);
  return timingSafeEqual(pad(x), pad(y)) && x.length === y.length && y.length > 0;
}
async function accessGateCheck(store, sent, want, now, ip) {
  if ((await failureCount(store, 'passcode-try/', ip, now, PASSCODE_WINDOW_MS)) >= PASSCODE_FAIL_LIMIT) return { error: 'too_many_tries', status: 429 };
  if (accessCodeMatches(sent, want)) return null;
  // Only a real guess counts toward the cap: a link that signs in on its own without the password (a code in the
  // URL) is refused but must not count against the address.
  if (!codeNorm(sent)) return { error: 'passcode', status: 401 };
  await recordFailure(store, 'passcode-try/', ip, now, PASSCODE_WINDOW_MS);
  return { error: 'passcode', status: 401 };
}

// Participant codes: wrong codes are counted per address (failures only), generously, because a classroom shares one address.
export const CODE_WINDOW_MS = 15 * 60000;
export const CODE_FAIL_LIMIT = 30;

// Emailed sign-in codes (enrollment.verifyEmail; needs the lab's email, mail.mjs). Email sign-in on its own proves nothing:
// anyone who knows a classmate's address could sign in as them. With verifyEmail, the first request sends a 6-digit code
// to the address and answers code_sent, the same answer whether or not the address may take part, so the answer never
// says who is enrolled. The participant then sends the email again with the code. Only a hash of the code is stored
// (email-code/{id}), it lasts EMAIL_CODE_MS, allows EMAIL_CODE_TRIES wrong tries, and is removed once used. A new code is
// sent at most once a minute and EMAIL_CODE_SENDS times an hour per address. Wrong codes also count toward the
// per-address limit on wrong participant codes (code-try/).
export const EMAIL_CODE_MS = 15 * 60000, EMAIL_CODE_TRIES = 5, EMAIL_CODE_SENDS = 5, EMAIL_CODE_GAP_MS = 60000;
const emailCodeKey = pid => `email-code/${pid}`;
const codeHash = (pepper, pid, code) => hmac(pepper, `email-code|${pid}|${code}`).toString('hex');
async function sendEmailCode(S, pid, email, pepper, now, mail) {
  const cur = await S.store.get(emailCodeKey(pid));
  const sends = ((cur && cur.sends) || []).filter(t => t > now - 3600000);
  if (cur && cur.createdAt > now - EMAIL_CODE_GAP_MS && cur.expiresAt > now) return;   // one was just sent: use that one
  if (sends.length >= EMAIL_CODE_SENDS) return;
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await S.store.set(emailCodeKey(pid), { hash: codeHash(pepper, pid, code), createdAt: now, expiresAt: now + EMAIL_CODE_MS, tries: 0, sends: [...sends, now] });
  await mail.send({ to: email, subject: 'Your sign-in code for a CCAIR Behavioral Lab study',
    text: `Your sign-in code is ${code}\n\nType it on the study page to continue. It works once and expires in ${EMAIL_CODE_MS / 60000} minutes.\n\nIf you did not try to sign in to a study, ignore this message.\n` });
}
async function checkEmailCode(S, pid, sent, pepper, now, ip) {
  if ((await failureCount(S.store, 'code-try/', ip, now, CODE_WINDOW_MS)) >= CODE_FAIL_LIMIT) return { error: 'too_many_tries', status: 429 };
  const code = String(sent == null ? '' : sent).replace(/\s+/g, '');
  const cur = await S.store.get(emailCodeKey(pid));
  const bad = async error => { await recordFailure(S.store, 'code-try/', ip, now, CODE_WINDOW_MS); return { error, status: 401 }; };
  if (!cur || !cur.hash) return bad('bad_email_code');
  if (cur.expiresAt <= now || cur.tries >= EMAIL_CODE_TRIES) return bad('email_code_expired');
  const want = Buffer.from(cur.hash, 'hex'), got = Buffer.from(codeHash(pepper, pid, code), 'hex');
  if (/^\d{6}$/.test(code) && timingSafeEqual(want, got)) return null;
  await update(S.store, emailCodeKey(pid), d => { d.tries = (d.tries || 0) + 1; });
  return bad('bad_email_code');
}

export async function login(S, creds = {}, now = Date.now(), opts = {}) {
  const ip = opts.ip || '';
  const store = S.store;
  const gate = (await getContent(store, S.type)).enrollment.passcode;
  // Preview and self-test links (test participants made by the research team) skip the access code.
  if (gate && creds.code != null) { const t = await loadParticipant(S, creds.code); if (!(t && t.test)) { const bad = await accessGateCheck(store, creds.passcode, gate, now, ip); if (bad) return bad; } }
  else if (gate) { const bad = await accessGateCheck(store, creds.passcode, gate, now, ip); if (bad) return bad; }
  let p;
  if (gate && creds.email == null && creds.panelId == null && creds.code == null) {
    // The access code alone: a new anonymous participant (the browser keeps the sign-in, so a reload goes on).
    const c0 = await getContent(store, S.type), en = c0.enrollment;
    if (notOpen(S, c0)) return NOT_OPEN;
    { const g = await sealGate(S, now); if (g) return g; }
    [p] = (await createParticipants(S, 1, { gapDays: en.gapDays, label: 'access-code', selfSignup: true }, now)).created;
    p = await loadParticipant(S, p.code);
  } else if (creds.email != null) {
    const email = normalizeEmail(creds.email), c0 = await getContent(store, S.type), en = c0.enrollment;
    const canSignUp = en.open && EMAIL_RE.test(email) && domainAllowed(email, en.domains);
    const pepper = await getPepper(store, canSignUp);
    const notEnrolled = { error: 'not_enrolled', status: 401, domains: en.open ? en.domains : [] };
    if (!pepper || !EMAIL_RE.test(email)) return notEnrolled;
    const pid = pidFor(pepper, email);
    p = await store.get(pKey(pid));
    const verify = en.verifyEmail === true;
    if (verify) {
      if (!opts.mail || !opts.mail.configured) return { error: 'mail_off', status: 503 };
      if (creds.emailCode == null || String(creds.emailCode).trim() === '') {
        if (p || (canSignUp && !notOpen(S, c0))) await sendEmailCode(S, pid, email, pepper, now, opts.mail);
        return { error: 'code_sent', status: 401, email };
      }
      const bad = await checkEmailCode(S, pid, creds.emailCode, pepper, now, opts.ip || '');
      if (bad) return bad;
    }
    if (!p) {
      if (!canSignUp) return notEnrolled;
      if (notOpen(S, c0)) return NOT_OPEN;
      { const g = await sealGate(S, now); if (g) return g; }
      // A code from the inbox already shows the address is right, so the "is this your email?" step is skipped.
      if (!creds.confirm && !verify) return { error: 'confirm_new', status: 401, email };
      [p] = await enroll(S, [pid], { gapDays: en.gapDays, label: en.label || null, selfSignup: true }, now, Math.random);
    }
    const seal = await sealerFor(S);
    await setNew(store, contactKey(p.code), { email: seal ? seal(email) : email, firstSeenAt: now });
    if (verify) await store.delete(emailCodeKey(pid));   // used: it cannot sign in again
  } else if (creds.panelId != null) {
    // Online panels (Prolific, MTurk, CloudResearch): the panel's participant ID arrives in the study link
    // (?PROLIFIC_PID=...). The study ID is a keyed hash of it, like an email, so the same person always gets the
    // same record and the panel ID itself is kept only under contact/{id} (for paying bonuses).
    const c0 = await getContent(store, S.type), en = c0.enrollment, panel = en.panel || {};
    const id = String(creds.panelId || '').trim();
    if (!panel.enabled || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return { error: 'not_enrolled', status: 401, domains: [] };
    const pepper = await getPepper(store, true), pid = 'P-' + hmac(pepper, 'panel|' + id).toString('hex').slice(0, 16);
    p = await store.get(pKey(pid));
    if (!p && notOpen(S, c0)) return NOT_OPEN;
    if (!p) { const g = await sealGate(S, now); if (g) return g; }
    if (!p) [p] = await enroll(S, [pid], { gapDays: en.gapDays, label: panel.label || 'panel', selfSignup: true }, now, Math.random);
    // keepId: false (a study whose consent promises the panel ID is stored only hashed) skips the raw copy; the
    // record is still found again from the same ID, but bonus lists and {pid} completion links cannot name it.
    if (panel.keepId !== false) { const seal = await sealerFor(S); await setNew(store, contactKey(p.code), { panelId: seal ? seal(id) : id, firstSeenAt: now }); }
    await recordPanelMeta(S, p.code, creds.panelMeta, now);   // the panel's study and session IDs (not identifying)
  } else {
    if ((await failureCount(store, 'code-try/', ip, now, CODE_WINDOW_MS)) >= CODE_FAIL_LIMIT) return { error: 'too_many_tries', status: 429 };
    p = await loadParticipant(S, creds.code);
    if (!p || PID_RE.test(p.code)) { await recordFailure(store, 'code-try/', ip, now, CODE_WINDOW_MS); return { error: 'invalid_code', status: 401 }; }
  }
  const u = await update(store, pKey(p.code), d => { d.lastSeenAt = now; });   // informational
  const rec = u.value || p;
  return { token: await issueToken(store, p.code, now), consented: !!rec.consentedAt, status: await statusOf(S, rec, now) };
}

export async function resume(S, pid, now = Date.now()) {
  const p = await loadParticipant(S, pid);
  if (!p) return { error: 'expired', status: 401 };
  return { consented: !!p.consentedAt, status: await statusOf(S, p, now) };
}

// opts.recording: the separate consent to have the voice recorded (studies that turn it on). Kept on the
// participant record, so it holds for later sessions; a participant who said no types instead of speaking.
export async function consent(S, code, agree, now = Date.now(), opts = {}) {
  const c = await getContent(S.store, S.type), rec = c.consent.recording;   // only asked (and kept) when the study records
  const recording = typeof opts.recording === 'boolean' && rec && rec.enabled ? opts.recording : undefined;
  if (agree && rec && rec.enabled && rec.required && recording !== true) return { error: 'recording_required', status: 400 };
  const measures = agree ? consentedMeasures(c, S.type.id, opts.measures) : [];   // optional behavior measures whose lines were shown
  if (agree) await setNew(S.store, `consent/${code}`, { at: now, ...(recording !== undefined ? { recording } : {}), ...(measures.length ? { measures } : {}) });
  const u = await update(S.store, pKey(code), d => {
    if (agree) { d.consentedAt = d.consentedAt || now; if (recording !== undefined && d.recordingConsent === undefined) d.recordingConsent = recording; if (measures.length && d.consentedAt === now) d.measures = measures; }
    else d.declinedAt = now;
  });
  if (u.error) return u.error === 'not_found' ? { error: 'invalid_code', status: 401 } : u;
  return agree ? { ok: true } : { ok: true, declined: true };
}

// The plan for session n: built by the study type, plus the survey questions this participant sees.
export function buildPlan(S, p, n, c, extra = {}) {
  const seedId = S.study.seedId || S.study.id;
  const rand = seeded(`${p.code}|${seedId}|s${n}`);
  const lsq = extra.latinRow != null ? applyRow(c, n, extra.latinRow) : null;   // Latin-square block order (latin.mjs)
  const plan = S.type.buildPlan(p, n, lsq ? lsq.content : c, rand, { seeded, shuffle, studyId: seedId });
  if (lsq) plan.latin = lsq.latin;
  const ctx = { session: n, condition: p.condition, ...(plan.surveyCtx || {}) };
  // Question and option order (order.mjs), from its own seed so the type's draws above are unchanged.
  const orand = seeded(`${p.code}|${seedId}|s${n}|order`), order = {};
  const ordered = (list, k) => { const r = randomizeQuestions(list, orand); if (r.shown) order[k] = r.shown; return r.items; };
  const preItems = ordered(itemsFor(c.survey.pre, 'pre', ctx, S.type), 'pre'), postItems = ordered(itemsFor(c.survey.post, 'post', ctx, S.type), 'post');
  if (Array.isArray(plan.questions)) plan.questions = ordered(plan.questions, 'questions');
  return { ...plan, session: n, contentVersion: c.version || 0, createdAt: Date.now(), condition: p.condition, embedded: resolveEmbedded(c.embedded, extra.embedded, { seal: extra.seal, panelParam: c.enrollment && c.enrollment.panel && c.enrollment.panel.enabled ? c.enrollment.panel.param : '' }),
    preItems, postItems, ...(Object.keys(order).length ? { order } : {}) };
}

// What the browser receives for a plan; the type decides what each trial exposes (never answer keys).
export function publicPlan(S, plan, state) {
  const done = new Set(state.trialsDone || []);
  return {
    session: plan.session, total: plan.trials.length,
    practice: plan.practice ? { index: 'practice', ...S.type.publicTrial(plan.practice, plan) } : null,
    practiceDone: !!state.practiceDone, preSurveyDone: !!state.preSurveyDone,
    preItems: publicQuestions(plan.preItems, plan.condition), postItems: publicQuestions(plan.postItems, plan.condition), embedded: plan.embedded || {},
    trials: plan.trials.map(t => ({ index: t.index, done: done.has(t.index), ...S.type.publicTrial(t, plan) })),
    ...(S.type.publicPlanExtras ? S.type.publicPlanExtras(plan, state) : {})
  };
}

export async function startSession(S, code, now = Date.now(), extra = {}) {
  let p = await loadParticipant(S, code);
  if (!p) return { error: 'invalid_code', status: 401 };
  if (!p.consentedAt && !(await S.store.get(`consent/${p.code}`))) return { error: 'no_consent', status: 403 };
  const c = await getContent(S.store, S.type), prog = await progressOf(S, p);
  const st = status(p, now, totalFor(S, p, c, prog), prog.completed);
  if (st.finished) return { error: 'finished', status: 409 };
  if (!st.available) return { error: 'not_yet', status: 409, availableAt: st.availableAt };
  const n = st.nextSession;
  // Before a session's plan (and a deferred arm) is created, the study's gate must be open; a closed gate asks the
  // participant to try again later and assigns nothing, so an outage never strands someone mid-session with an arm.
  if (!(await getPlan(S, p, n))) {
    const why = await sessionGate(S, c, n, now);
    if (why) { await S.store.set(`gated/${why}/${p.code}-${now}`, { at: now, session: n }); return { error: why, status: 503, retryAfterSec: 120 }; }
  }
  if (!p.condition && n >= assignAt(S, c)) {
    p = await assignNow(S, p, now);
    if (p.screenedOut) return { error: 'finished', status: 409 };   // every arm was full (quota)
  }
  // Per-participant counterbalancing the type assigns with the arm (for example a clip list), kept on the record.
  if (p.condition && !p.flags && n >= assignAt(S, c) && S.type.assignFlags) {
    const flags = await S.type.assignFlags(S, p, c);
    const u = await update(S.store, pKey(p.code), d => { if (!d.flags) d.flags = flags; });
    p = u.value || p;
  }
  let plan = await getPlan(S, p, n), startedNow = false;
  if (!plan) {   // written once: whoever writes first wins and everyone reads that copy
    const latinRow = await chooseRow(S, p, n, c);
    if (await setNew(S.store, planKey(p.code, n), buildPlan(S, p, n, c, { ...extra, latinRow, seal: await sealerFor(S) }))) {
      await S.store.set(`started/${p.code}/s${n}-${now}`, { at: now });
      if (latinRow != null) await S.store.set(markerKey(p, n, latinRow), { at: now });
      startedNow = true;
    }
    plan = await S.store.get(planKey(p.code, n));
    if (n === 1 && p.totalSessions == null) await update(S.store, pKey(p.code), d => { if (d.totalSessions == null) d.totalSessions = S.type.sessionCount(c); });
  }
  // The plan was stored but the marks that go with it were not (the request failed between the two): put them back, with the
  // time the plan was made. Safe to run again: the keys are the same each time.
  if (prog.sessions[n]?.startedAt == null && !startedNow && plan?.createdAt) {
    await S.store.set(`started/${p.code}/s${n}-${plan.createdAt}`, { at: plan.createdAt, repaired: true });
    if (plan.latin) await S.store.set(markerKey(p, n, plan.latin.row), { at: plan.createdAt });
  }
  const s = prog.sessions[n] || {};
  const state = { trialsDone: s.trialsDone || [], practiceDone: s.practiceDone || !plan.practice, preSurveyDone: s.preSurveyDone || !(plan.preItems || []).length, code: p.code };   // code: for types that bind data to the participant (multimodal recordingTag)
  const measures = activeMeasures(c, S.type.id, p);   // the measures this browser should make (only paragraph and page times need it)
  return { ...publicPlan(S, plan, state), contentVersion: plan.contentVersion, ...(measures.length ? { measures } : {}) };
}

export async function viewTrial(S, code, session, index, now = Date.now()) {
  if (!(Number.isInteger(session) && session > 0 && session < 100 && Number.isInteger(index) && index >= 0 && index < 1000)) return { error: 'bad_index', status: 400 };
  await S.store.set(`views/${code}/s${session}/t${index}/${now}-${randomBytes(3).toString('hex')}`, { at: now });
  return { ok: true };
}

// Browser timing for one trial (participant.js): onset on the performance.now() clock, onset after the screen was
// built, the session's measured frame interval, and whether the session's media were preloaded.
export function cleanTiming(t) {
  if (!t || typeof t !== 'object') return null;
  const n = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 100) / 100 : null);
  const out = { onsetMs: n(t.onsetMs, 0, 864e5 * 7), onsetDelayMs: n(t.onsetDelayMs, -1000, 600000), firstSubmitMs: n(t.firstSubmitMs, 0, 864e5 * 7), frameMs: n(t.frameMs, 1, 1000), preloaded: typeof t.preloaded === 'boolean' ? t.preloaded : null };
  return Object.values(out).some(v => v != null) ? out : null;
}
const jsonSize = v => { try { return JSON.stringify(v).length; } catch { return Infinity; } };

export async function saveTrial(S, code, session, index, data, now = Date.now()) {
  const store = S.store, p = await loadParticipant(S, code);
  if (!p) return { error: 'invalid_code', status: 401 };
  const kind = index === 'practice' ? 'practice' : 'trial';
  const key = kind === 'trial' ? `data/${p.code}/s${session}/t${index}` : `data/${p.code}/s${session}/practice`;
  const had = await store.get(key);
  if (had) {   // re-sends never overwrite the first answer; they finish a step that failed after it was stored
    let why = null;
    if (kind === 'trial' && !p.screenedOut && S.type.screenOutReason) { const t = (await getPlan(S, p, session))?.trials[index]; why = t ? S.type.screenOutReason(had, t) : null; }
    if (why) await screenOut(S, p.code, why, had.receivedAt);
    await sealAfterSave(S, p, session, index);
    return { ok: true, repeat: true, ...(why ? { screenedOut: true } : {}) };
  }
  const c = await getContent(store, S.type), prog = await progressOf(S, p);
  const st = status(p, now, totalFor(S, p, c, prog), prog.completed);
  const plan = await getPlan(S, p, session);
  if (st.finished || session !== st.nextSession || !plan) return { error: 'wrong_session', status: 409 };
  const t = kind === 'trial' ? plan.trials[index] : plan.practice;
  if (!t) return { error: 'bad_index', status: 400 };
  // Hook: a study type that owns a trial's data (the economic game writes its round records on the server) takes over the save.
  if (kind === 'trial' && S.type.saveTrialHook) { const h = await S.type.saveTrialHook(S, p, plan, index, data, now); if (h) return h; }
  const seal = await sealerFor(S);   // the type passes plan.seal to cleanAnswers and seals its own free text (seal.mjs)
  if (seal) Object.defineProperty(plan, 'seal', { value: seal, enumerable: false });
  const clean = S.type.cleanTrialData(data, t, plan);
  if (seal && seal.requireBrowser && seal.plainText) return SEAL_REQUIRED;
  if (seal && (seal.fromBrowser || seal.sealedHere)) clean.sealed = seal.counts();   // how many values the browser sealed, and how many the server had to
  const timing = cleanTiming(data && data.timing);   // engine-level, for every type: stimulus onset and the display's frame interval
  if (timing) clean.timing = timing;
  const fsc = cleanFullscreen(data && data.fullscreen);   // full screen at onset, and each exit during the item
  if (fsc) clean.fullscreen = fsc;
  // TraceLab's per-item measures, for every type: a type that does not keep them itself (reaction, game) used to
  // drop them, which left trial_ms and the other trace columns empty.
  if (!clean.traces && data?.traces && typeof data.traces === 'object' && jsonSize(data.traces) <= 50000) clean.traces = data.traces;
  if (!clean.traces && data?.traces && typeof data.traces === 'object') clean.tracesDropped = jsonSize(data.traces);   // too large to keep: say so, since blank measures look like no activity
  if (kind === 'trial') {
    // The raw event log (rawlog.mjs), without any typed text. It is written before the record that describes it: when the save
    // fails between the two, the browser sends the item again and both are written, so a record never claims a log that a
    // failed write lost. If the log alone cannot be stored, the answers are saved and the record says the log is lost.
    const raw = prepareRaw(data?.rawEvents, plan);
    if (raw.summary) clean.raw = raw.summary;
    const active = activeMeasures(await getContent(store, S.type), S.type.id, p);   // optional measures (measures.mjs): on, and agreed to
    const m = active.length ? captureTrial(active, data) : null;
    if (m) clean.m = m;
    // The type's record fields include a copy of the item and answer key as scored, so later content
    // edits never change this record.
    const rec = { code: p.code, condition: p.condition, session, index, ...S.type.recordFields(t, plan), contentVersion: plan.contentVersion, receivedAt: now, data: clean,
      ...(plan.order?.questions ? { shown: plan.order.questions } : {}), ...(plan.latin ? { latin: plan.latin } : {}) };
    if (raw.events.length && !(await saveRaw(store, `raw/${p.code}/s${session}/t${index}`, { code: p.code, session, index, events: raw.events }))) clean.raw.lost = true;
    if (!(await setNew(store, key, rec))) { await sealAfterSave(S, p, session, index); return { ok: true, repeat: true }; }
    // A gate item (for example an equipment check) can end the study for this participant.
    const why = S.type.screenOutReason ? S.type.screenOutReason(rec, t) : null;
    // Screen out before sealing: a re-send after a failed seal takes the repeat path, which seals but does not screen out.
    if (why) { await screenOut(S, p.code, why, now); await sealAfterSave(S, p, session, index); return { ok: true, screenedOut: true }; }
  } else if (!(await setNew(store, key, { code: p.code, session, contentVersion: plan.contentVersion, receivedAt: now, data: clean }))) { await sealAfterSave(S, p, session, index); return { ok: true, repeat: true }; }
  await sealAfterSave(S, p, session, index);
  return { ok: true };
}

// A type that keeps readable working records while an item runs (a conversation's turns, which the server needs for the next
// reply) seals them here, once the item's answer is stored. Without a study key nothing changes. Safe to run again: a repeated
// save runs it too, so a failure part-way is finished by the retry, and values that are already sealed stay as they are.
async function sealAfterSave(S, p, session, index) {
  if (!S.type.sealAfterSave) return;
  const seal = await sealerFor(S);
  if (!seal) return;
  const plan = await getPlan(S, p, session);
  if (plan) await S.type.sealAfterSave(S, p, plan, index, seal);
}

async function saveRaw(store, key, value) {
  for (let i = 0; i < 2; i++) { try { await store.set(key, value); return true; } catch { /* once more, then the record says so */ } }
  return false;
}

// A study that requires browser sealing (seal.mjs, requireBrowser) refuses free text that arrives readable.
const SEAL_REQUIRED = { error: 'seal_required', status: 400, hint: 'This study accepts answers only when they are encrypted in your browser. Please use a current version of Chrome, Edge, Firefox, or Safari.' };

export async function saveSurvey(S, code, session, kind, data, now = Date.now(), extra = {}) {
  const store = S.store, p = await loadParticipant(S, code);
  if (!p) return { error: 'invalid_code', status: 401 };
  if (!['pre', 'post'].includes(kind)) return { error: 'bad_kind', status: 400 };
  const c = await getContent(store, S.type), key = `data/${p.code}/s${session}/survey-${kind}`;
  const had = await store.get(key);
  if (had) {   // sent again: the answers stay as first stored, and any step that failed after them is finished
    let prog = await progressOf(S, p);
    if (kind === 'post' && prog.sessions[session]?.completedAt == null) { await store.set(`done/${p.code}/s${session}-${had.receivedAt}`, { at: had.receivedAt }); prog = await progressOf(S, p); }
    const why = !p.screenedOut && had.contentVersion === (c.version || 0) && S.type.screenSurvey ? S.type.screenSurvey(c, kind, session, had.data || {}) : null;
    const pNow = why ? await screenOut(S, p.code, why, had.receivedAt) : p;
    return { ok: true, repeat: true, ...(why ? { screenedOut: true } : {}), status: status(pNow || p, now, totalFor(S, p, c, prog), prog.completed) };
  }
  const prog = await progressOf(S, p), st = status(p, now, totalFor(S, p, c, prog), prog.completed);
  const plan = await getPlan(S, p, session);
  if (st.finished || session !== st.nextSession || !plan) return { error: 'wrong_session', status: 409 };
  if (kind === 'post' && (prog.sessions[session]?.trialsDone.length || 0) < plan.trials.length) return { error: 'trials_incomplete', status: 409 };
  const items = (kind === 'pre' ? plan.preItems : plan.postItems) || [], seal = await sealerFor(S);
  const answers = cleanAnswers(data, items, { condition: p.condition, embedded: plan.embedded, seal });
  if (seal && seal.requireBrowser && seal.plainText) return SEAL_REQUIRED;
  const sealed = seal && (seal.fromBrowser || seal.sealedHere) ? { sealed: seal.counts() } : {};
  const m = captureSurvey(activeMeasures(c, S.type.id, p), extra.pages);
  const created = await setNew(store, key, { code: p.code, condition: p.condition, session, kind, contentVersion: plan.contentVersion, receivedAt: now, ...(plan.order?.[kind] ? { shown: plan.order[kind] } : {}),
    ...(plan.embedded && Object.keys(plan.embedded).length ? { embedded: plan.embedded } : {}), ...sealed, ...(m ? { m } : {}), data: answers });
  if (created && kind === 'post') await store.set(`done/${p.code}/s${session}-${now}`, { at: now });
  // Screening questions (for example eligibility): the type's rules decide whether these answers end the study.
  const why = created && S.type.screenSurvey ? S.type.screenSurvey(c, kind, session, (await store.get(key))?.data || {}) : null;
  const pNow = why ? await screenOut(S, p.code, why, now) : p;
  const after = await progressOf(S, p);
  return { ok: true, repeat: !created || undefined, ...(why ? { screenedOut: true } : {}), status: status(pNow || p, now, totalFor(S, p, c, after), after.completed) };
}

// ---------- enrollment ----------
// A builder study whose consent is not marked IRB-approved takes no new self sign-ups: the first real one would lock its
// structure (lockStructure), and the draft consent banner already says not to enroll. Previews and staff-made codes still work.
const NOT_OPEN = { error: 'not_open', status: 403 };
// A study does not start taking real sign-ups without a sealing key unless its owner chose that (meta/unsealed-ok).
// A study that already has a real sign-up is let through (and marked, so the scan runs at most once). Applies to every
// study, built-in ones included: they use the same per-study key and owner override. Only new self-sign-ups come here;
// test participants and people signing in again never do.
async function sealGate(S, now) {
  if ((await sealInfo(S.store)).enabled) return null;
  if (await S.store.get('meta/key-required')) return { error: 'not_ready', status: 503, hint: 'This study is not open yet. Please try again later.' };   // owner chose "Require a key again"
  if (await S.store.get('meta/unsealed-ok')) return null;
  if (await hasRealSignup(S)) { await S.store.set('meta/unsealed-ok', { reason: 'existing', at: now }); return null; }
  return { error: 'not_ready', status: 503, hint: 'This study is not open yet. Please try again later.' };
}
const notOpen = (S, c) => !!(S.type.structureOf && c.builder && !(c.consent && c.consent.approved));
// Conditions are assigned by minimization: the condition with the fewest participants so far (ties at
// random), counted from write-once marker keys. Test participants are counted separately.
// capped (self sign-ups): conditions at their quota are skipped, and null means the study is full (quota.mjs).
async function pickCondition(S, test, rand, capped = false) {
  const c = await getContent(S.store, S.type);
  let conds = S.type.conditionsOf(c), pre = test ? 'cond-test' : 'cond';
  if (capped && !test) { conds = (await quotaState(S, c, conds)).open; if (!conds.length) return null; }
  const counts = await Promise.all(conds.map(cn => S.store.list(`${pre}/${cn}/`).then(k => k.length)));
  const min = Math.min(...counts), opts = conds.filter((cn, i) => counts[i] === min);
  return opts[Math.floor(rand() * opts.length)];
}

// The structure lock (docs/designs/study-builder.md): the first real participant record of a study whose type returns
// a structure fingerprint writes lock/structure. setNew: the first write wins; deleting the participant never removes it.
export async function lockStructure(S, c, now = Date.now()) {
  if (S.type.structureOf && S.type.structureOf(c) != null) await setNew(S.store, 'lock/structure', { at: now });
}

export async function enroll(S, ids, opts, now, rand) {
  const made = [];
  const c = await getContent(S.store, S.type), conds = S.type.conditionsOf(c), defer = deferred(S, c);
  for (const id of ids) {
    // A fixed condition is only for test participants (previewing one arm); real ones are always balanced.
    // Deferred assignment (assignAtSession > 1) leaves the arm, and the quota check, to the session that assigns it.
    const fixed = opts.test && conds.includes(opts.condition) ? opts.condition : null;
    // A type that sets allocateAtEnroll takes the arm from its own list here (permuted blocks claimed by write-once slots,
    // so a class signing up in the same second cannot pile into one arm); null from it falls back to minimization.
    let own = null;
    if (!fixed && !defer && S.type.allocateAtEnroll) {
      // One allocation per code: two sign-ins for the same person at once (a double click, two tabs) must not both claim
      // a slot, or one slot's arm would go unused. The second waits for the first one's record instead.
      if (!(await setNew(S.store, `alloc-who/${id}`, { at: now }))) {
        let p = null;
        for (let t = 0; t < 40 && !(p = await S.store.get(pKey(id))); t++) await new Promise(r => setTimeout(r, 250));
        if (p) { made.push(p); continue; }
      } else own = await S.type.allocate(S, { code: id, test: !!opts.test, selfSignup: !!opts.selfSignup }, c);
    }
    const condition = fixed || own || (defer ? null : await pickCondition(S, !!opts.test, rand, !!opts.selfSignup));
    const full = !fixed && !defer && condition == null;
    const p = { code: id, condition, createdAt: now, gapDays: opts.gapDays ?? DEFAULT_GAP, label: opts.label || null, test: !!opts.test, selfSignup: !!opts.selfSignup,
      ...(full ? { screenedOut: { at: now, reason: 'quota_full' } } : {}) };   // the study (or every open condition) is full
    if (await setNew(S.store, pKey(id), p)) { if (condition != null) await S.store.set(`${p.test ? 'cond-test' : 'cond'}/${condition}/${id}`, { at: now }); made.push(p); }
    else made.push(await S.store.get(pKey(id)));
  }
  if (!opts.test && made.some(p => p && !p.test)) await lockStructure(S, c, now);
  return made;
}

// design.gate = { session, voice, maxActive, activeMinutes }: before that session starts, the lab's speech and voice
// services must answer (voice: true) and fewer than maxActive people may have started it in the last activeMinutes
// (default 60), which caps how many live sessions the voice machine serves at once. Returns why it is closed, or null.
export async function sessionGate(S, c, n, now = Date.now(), health = { asr: asrHealthy, tts: ttsHealthy }) {
  const g = c && c.design && c.design.gate;
  if (!g || Number(g.session) !== n) return null;
  if (g.voice) {
    const [a, t] = await Promise.all([health.asr(), health.tts()]);
    if (!a || !t) return 'voice_unavailable';
  }
  if (Number(g.maxActive) > 0) {
    const since = now - (Number(g.activeMinutes) || 60) * 60000;
    const active = (await S.store.list('started/')).filter(k => { const m = k.match(/\/s(\d+)-(\d+)$/); return m && Number(m[1]) === n && Number(m[2]) >= since; }).length;
    if (active >= Number(g.maxActive)) return 'lab_busy';
  }
  return null;
}

// Deferred assignment: a study whose type says so (assignAtSession > 1) picks the arm when the participant starts
// that session, so people screened out in earlier sessions never hold an arm or count toward one.
const assignAt = (S, c) => (S.type.assignAtSession ? S.type.assignAtSession(c) : 1);
// deferAssignment: the arm is chosen when session 1 starts (after login has recorded the panel's study ID), not at enrollment.
// It is a boolean, or a function of the content (multimodal: only studies built on the canvas).
const deferred = (S, c) => { const d = S.type.deferAssignment; return assignAt(S, c) > 1 || !!(typeof d === 'function' ? d(c) : d); };
async function assignNow(S, p, now, rand = Math.random) {
  // A type can allocate from its own list (for example permuted blocks fixed in advance); otherwise minimization.
  const condition = (S.type.allocate && await S.type.allocate(S, p, await getContent(S.store, S.type))) || await pickCondition(S, !!p.test, rand, !!p.selfSignup);
  if (condition == null) return screenOut(S, p.code, 'quota_full', now);   // a self sign-up arriving when every arm is full
  const u = await update(S.store, pKey(p.code), d => { if (!d.condition) d.condition = condition; });
  const rec = u.value || p;
  if (rec.condition === condition) await setNew(S.store, `${p.test ? 'cond-test' : 'cond'}/${condition}/${p.code}`, { at: now });
  return rec;
}

// Screening out: the participant ends here (status reports finished and screenedOut); the reason is kept.
export async function screenOut(S, code, reason, now = Date.now()) {
  await setNew(S.store, `screenout/${code}`, { at: now, reason: String(reason).slice(0, 80) });
  const u = await update(S.store, pKey(code), d => { if (!d.screenedOut) d.screenedOut = { at: now, reason: String(reason).slice(0, 80) }; });
  return u.value;
}

export async function createParticipants(S, count, opts = {}, now = Date.now(), rand = Math.random) {
  const ids = [], prefix = S.study.codePrefix || 'VC';
  for (let i = 0; i < count; i++) { let code; do { code = newCode(prefix, rand); } while (ids.includes(code) || await S.store.get(pKey(code))); ids.push(code); }
  const made = await enroll(S, ids, opts, now, rand);
  return { created: made.map(p => ({ code: p.code, condition: p.condition, label: p.label, gapDays: p.gapDays, test: p.test })) };
}

// Self-test participants: fixed condition, outside the assignment counts.
export async function createTestParticipant(S, condition, now = Date.now(), rand = Math.random) {
  const conds = S.type.conditionsOf(await getContent(S.store, S.type));
  if (!conds.includes(condition)) return { error: 'bad_condition', status: 400 };
  let code; do { code = newCode(S.study.codePrefix || 'VC', rand); } while (await S.store.get(pKey(code)));
  const p = { code, condition, createdAt: now, gapDays: 0, label: 'self-test', test: true, selfTest: true };
  await S.store.set(pKey(code), p);
  return p;
}

export async function addRoster(S, emails, opts = {}, now = Date.now(), rand = Math.random) {
  const pepper = await getPepper(S.store, true), seal = await sealerFor(S);   // sealed like a self-signup email when the study has a key
  const invalid = [], ids = []; let existing = 0;
  for (const raw of emails) {
    const e = normalizeEmail(raw);
    if (!e) continue;
    if (!EMAIL_RE.test(e)) { invalid.push(String(raw).slice(0, 100)); continue; }
    const id = pidFor(pepper, e);
    if (ids.includes(id)) continue;
    if (await S.store.get(pKey(id))) { existing++; continue; }
    ids.push(id); await setNew(S.store, contactKey(id), { email: seal ? seal(e) : e, addedAt: now });
  }
  await enroll(S, ids, opts, now, rand);
  return { added: ids.length, existing, invalid };
}

// ---------- admin queries ----------

export async function lookupEmails(S, emails, now = Date.now()) {
  const pepper = await getPepper(S.store), c = await getContent(S.store, S.type), out = [];
  for (const raw of emails.slice(0, 2000)) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    const p = pepper && EMAIL_RE.test(email) ? await S.store.get(pKey(pidFor(pepper, email))) : null;
    if (!p) { out.push({ email, enrolled: false }); continue; }
    const prog = await progressOf(S, p), total = totalFor(S, p, c, prog), st = status(p, now, total, prog.completed);
    out.push({ email, enrolled: true, totalSessions: total, id: p.code, consented: !!p.consentedAt, declined: !!p.declinedAt,
      completedSessions: st.completed, finished: !!st.finished, lastCompletedAt: prog.completed.slice(-1)[0]?.completedAt || null });
  }
  return out;
}

// What an export needs to plan its batches: each participant's code and whether they are a test participant. One list and
// one read per participant, all at once, instead of listParticipants' progress for everyone (several lists each).
export async function exportCodes(S) {
  const keys = await S.store.list('participants/');
  return (await getMany(S.store, keys, 100)).filter(([, v]) => v).map(([, v]) => ({ code: v.code, test: !!v.test, label: v.label }))
    .sort((a, b) => (a.label || a.code).localeCompare(b.label || b.code))   // the same order as listParticipants, so exports keep their row order
    .map(({ code, test }) => ({ code, test }));
}

// Keys under prefix (data/, done/, started/), grouped by participant code: three lists for the whole study instead of three
// per participant. Each key is <prefix><code>/...
function byCode(keys, prefix) {
  const out = {};
  for (const k of keys) { const end = k.indexOf('/', prefix.length); if (end < 0) continue; const code = k.slice(prefix.length, end); (out[code] || (out[code] = [])).push(k); }
  return out;
}

export async function listParticipants(S, now = Date.now()) {
  const st = S.store;
  const [c, pkeys, data, done, started] = await Promise.all([getContent(st, S.type), st.list('participants/'), st.list('data/'), st.list('done/'), st.list('started/')]);
  const people = (await getMany(st, pkeys, 100)).map(([, p]) => p).filter(Boolean);
  const D = byCode(data, 'data/'), F = byCode(done, 'done/'), B = byCode(started, 'started/');
  const out = await inBatches(people, 100, async p => {
    const prog = await progressOf(S, p, { dataKeys: D[p.code] || [], doneKeys: F[p.code] || [], startKeys: B[p.code] || [] }), total = totalFor(S, p, c, prog), st = status(p, now, total, prog.completed);
    const cur = st.nextSession && prog.sessions[st.nextSession];
    const plan = cur && cur.startedAt ? await getPlan(S, p, st.nextSession) : null;
    return { code: p.code, type: PID_RE.test(p.code) ? (p.selfSignup ? 'email (self)' : 'email') : 'code', condition: p.condition, label: p.label, test: !!p.test, gapDays: p.gapDays, consented: !!p.consentedAt, declined: !!p.declinedAt,
      screenedOut: p.screenedOut ? p.screenedOut.reason : null, flags: p.flags || null,
      completedSessions: st.completed, nextSession: st.nextSession || null, availableAt: st.availableAt || null, lastSeenAt: p.lastSeenAt || null,
      totalSessions: total, inProgress: cur ? cur.trialsDone.length : 0, inProgressOf: plan ? plan.trials.length : 0 };
  });
  return out.sort((a, b) => (a.label || a.code).localeCompare(b.label || b.code));
}

async function exportParticipant(S, rec, dataKeys) {
  const { pin, pinFails, pinLockUntil, sessions, completed, ...p } = rec;
  const [prog, views] = await Promise.all([progressOf(S, rec, { dataKeys }), S.store.list(`views/${rec.code}/`)]);   // one round of lists, not two
  p.completed = prog.completed;
  p.sessions = Object.fromEntries(Object.entries(prog.sessions).map(([n, s]) => [n, { startedAt: s.startedAt, completedAt: s.completedAt, trialsDone: s.trialsDone.sort((a, b) => a - b),
    practiceDone: s.practiceDone, preSurveyDone: s.preSurveyDone,
    views: views.filter(k => k.startsWith(`views/${rec.code}/s${n}/`)).reduce((m, k) => { const i = k.split('/')[3].slice(1); m[i] = (m[i] || 0) + 1; return m; }, {}) }]));
  return p;
}

// Records for a batch of participants (the admin page asks in small batches, so no request reads the
// whole study).
export async function exportRecords(S, codes) {
  const list = codes && codes.length ? codes : (await S.store.list('participants/')).map(k => k.slice(13));
  // Storage waits are what an export costs, so everything that does not depend on something else runs at the same time:
  // the data lists and the participant records first, then the records, and each participant's progress lists
  // (built from the data list already in hand).
  const [lists, people] = await Promise.all([Promise.all(list.map(code => S.store.list(`data/${code}/`))), getMany(S.store, list.map(pKey), 100)]);
  const byCode = Object.fromEntries(list.map((code, i) => [code, lists[i]]));
  const recs = people.map(([, v]) => v).filter(Boolean);
  const [fetched, participants] = await Promise.all([getMany(S.store, lists.flat(), 100), inBatches(recs, 25, r => exportParticipant(S, r, byCode[r.code]))]);
  const records = fetched.filter(([, v]) => v).map(([key, v]) => ({ key, ...v }));
  return { study: S.study.id, type: S.type.id, exportedAt: new Date().toISOString(), participants, records };
}

// One participant's raw logs. check says whether each is the log its trial record describes (rawlog.mjs, checkRaw); a log that
// should be there and is not is listed with no events. Typed text in a log stored by an earlier version is replaced by its
// length here; the stored log itself is not changed.
export async function exportRaw(S, code) {
  const [raws, recs, plans] = await Promise.all(['raw', 'data', 'plans'].map(async x =>
    new Map((await getMany(S.store, (await S.store.list(`${x}/${code}/`)).filter(k => x === 'plans' || /\/t\d+$/.test(k)))).filter(([, v]) => v).map(([k, v]) => [k.slice(x.length + 1), v]))));
  const rules = {}, rulesFor = s => rules[s] || (rules[s] = fieldRules(plans.get(`${code}/s${s}`)));
  return [...new Set([...raws.keys(), ...recs.keys()])].map(k => {
    const v = raws.get(k), rec = recs.get(k), check = checkRaw(rec, v);
    if (!v) return check === 'none' ? null : { code, session: rec.session, index: rec.index, events: [], check };
    return { ...v, events: redactEvents(v.events, rulesFor(v.session)).events, check };
  }).filter(Boolean);
}

// The raw TraceLab events as one row per event, for analysis software that wants a table rather than JSON lines.
// t_ms counts from the trial's start (its item_begin event). Columns every event can have come first; anything else
// an event carries goes into details as JSON. Definitions: static/lab/CODEBOOK.md ("Raw events CSV").
export const EVENT_COLUMNS = ['code', 'session', 'trial_index', 't_ms', 'type', 'target', 'x', 'y', 'pointer', 'key', 'field', 'value', 'ms', 'details', 'seq', 'log_check'];
const EVENT_OWN = new Set(['t', 'type', 'item', 'target', 'x', 'y', 'pt', 'k', 'field', 'value', 'dwell', 'hold', 'ms', 'n']);
export async function rawEventRows(S, code) {
  const recs = (await exportRaw(S, code)).sort((a, b) => (a.session - b.session) || (a.index - b.index));
  const rows = [];
  for (const r of recs) {
    const ev = Array.isArray(r.events) ? r.events.filter(e => e && typeof e.t === 'number') : [];
    const begin = ev.find(e => e.type === 'item_begin'), t0 = begin ? begin.t : ev.length ? ev[0].t : 0;
    // A log that should be there and is not still gets a row, so its absence is visible in the file.
    if (!ev.length) rows.push({ ...Object.fromEntries(EVENT_COLUMNS.map(c => [c, ''])), code: r.code, session: r.session, trial_index: r.index, type: 'log_' + (r.check === 'lost' ? 'lost' : 'missing'), log_check: r.check });
    for (const e of ev) {
      const rest = Object.fromEntries(Object.entries(e).filter(([k]) => !EVENT_OWN.has(k)));
      const ms = e.dwell ?? e.hold ?? e.ms;
      rows.push({ code: r.code, session: r.session, trial_index: r.index, t_ms: Math.round((e.t - t0) * 10) / 10, type: String(e.type || ''),
        target: e.target ?? '', x: e.x ?? '', y: e.y ?? '', pointer: e.pt ?? '', key: e.k ?? '', field: e.field ?? '',
        value: e.value == null ? '' : typeof e.value === 'object' ? JSON.stringify(e.value) : e.value, ms: ms ?? '',
        details: Object.keys(rest).length ? JSON.stringify(rest) : '', seq: e.n ?? '', log_check: r.check });
    }
  }
  return rows;
}

// One analysis row per trial: shared columns, then the type's measures. Definitions: static/lab/CODEBOOK.md.
// condition: the arm the record was made under. A builder study that assigns at session 2 or later records session-1
// rows before the arm exists; those take the participant's arm once it is known, so filtering on condition keeps them.
export function trialRow(S, r, p, c = null) {
  const d = r.data || {}, s = p?.sessions?.[r.session] || {}, prev = (p?.completed || []).find(x => x.session === r.session - 1);
  return {
    code: r.code, condition: r.condition || p?.condition || '', test: p?.test ? 1 : 0, label: p?.label || '', self_signup: p?.selfSignup ? 1 : 0,
    session: r.session, trial_index: r.index,
    ...S.type.trialRow(r),
    trial_ms: d.traces?.durationMs ?? '', mouse_path_px: d.traces?.mousePathPx ?? '', idle_ms: d.traces?.idleMs ?? '', hidden_ms: d.traces?.hiddenMs ?? '',
    ...traceColumns(d.traces, d.raw), traces_dropped: d.tracesDropped ? 1 : d.traces ? 0 : '',
    onset_ms: d.timing?.onsetMs ?? '', onset_delay_ms: d.timing?.onsetDelayMs ?? '', first_submit_ms: d.timing?.firstSubmitMs ?? '', frame_ms: d.timing?.frameMs ?? '', preloaded: d.timing?.preloaded == null ? '' : d.timing.preloaded ? 1 : 0,
    fullscreen: d.fullscreen ? (d.fullscreen.atOnset ? 1 : 0) : '', fullscreen_exits: d.fullscreen ? d.fullscreen.exitsMs.length : '', fullscreen_exit_ms: d.fullscreen ? d.fullscreen.exitsMs.join('|') : '',
    views: s.views?.[r.index] ?? '', viewport_w: d.viewport?.w ?? '', viewport_h: d.viewport?.h ?? '',
    received_at: r.receivedAt ? new Date(r.receivedAt).toISOString() : '',
    session_started_at: s.startedAt ? new Date(s.startedAt).toISOString() : '', session_completed_at: s.completedAt ? new Date(s.completedAt).toISOString() : '',
    days_since_prev_session: prev && s.startedAt ? ((s.startedAt - prev.completedAt) / 864e5).toFixed(2) : '',
    content_version: r.contentVersion ?? 0,
    ...orderColumns(r.shown),   // the order the item's questions and options were shown in, when shuffled
    ...latinColumns(r.latin),   // the Latin-square row and block order of this session
    ...trialMeasures(S.type.id, r, c)   // optional behavior measures (none while they are off)
  };
}

// TraceLab's per-item behavior measures (static/lab/tracelab/tracelab.js). Columns a TraceLab version did not
// measure are left blank, never 0, so records from before 0.2.0 do not read as "no keys pressed".
function traceColumns(tr, raw) {
  const t = tr || {}, v = k => t[k] ?? '';
  return {
    first_interaction_ms: v('firstInteractionMs'), no_input_ms: v('noInputMs'), longest_no_input_ms: v('longestNoInputMs'),
    clicks: v('clicks'), pointer_type: v('pointerType'), scroll_px: v('scrollPx'), window_blurs: t.traceVersion ? v('windowBlurs') : '',
    keystrokes: v('keystrokes'), deletions: v('deletions'), paste_count: v('pastes'), key_interval_ms: v('keyIntervalMedianMs'), key_hold_ms: v('keyHoldMedianMs'), typing_pauses: v('typingPauses'),
    key_interval_cv: v('keyIntervalCv'), scripted_events: 'untrustedInputs' in t ? (t.untrustedInputs || 0) + (t.unpressedClicks || 0) : '',
    trace_version: t.traceVersion || (tr ? '0.1.0' : ''), raw_events: raw ? raw.kept : '', raw_events_sent: raw ? raw.sent : '',
    raw_status: rawStatus(raw), raw_missing: raw?.seq ? raw.seq.missing : '', item_started_at: raw?.startedAt ? new Date(raw.startedAt).toISOString() : '', clock_diff_ms: raw?.clockDiffMs ?? '',
    save_retries: 'saveRetries' in t ? t.saveRetries : ''
  };
}

export function surveyRow(r, p, S = null, c = null) {
  const row = { code: r.code, condition: r.condition || p?.condition || '', test: p?.test ? 1 : 0, label: p?.label || '', self_signup: p?.selfSignup ? 1 : 0,
    session: r.session, survey: r.kind, content_version: r.contentVersion ?? 0, received_at: r.receivedAt ? new Date(r.receivedAt).toISOString() : '' };
  for (const [k, v] of Object.entries(r.embedded || {})) if (/^[a-z][a-z0-9_]{0,40}$/.test(k)) row[`ed_${k}`] = v;   // embedded data (URL parameters, constants)
  for (const [k, v] of Object.entries(r.data || {})) if (/^[a-z][a-z0-9_]{0,40}$/.test(k)) row[k in row ? `q_${k}` : k] = v;
  return Object.assign(row, orderColumns(r.shown, row), S ? surveyMeasures(S.type.id, r, c) : {});
}

export async function exportRows(S, kind, codes) {
  const { records, participants } = await exportRecords(S, codes), c = await getContent(S.store, S.type);
  const byCode = Object.fromEntries(participants.map(p => [p.code, p]));
  if (kind === 'surveys') return records.filter(r => /\/survey-(pre|post)$/.test(r.key)).map(r => surveyRow(r, byCode[r.code], S, c));
  // Hook: a study type may build its own trial rows (the economic game writes one row per round and stage).
  if (S.type.exportTrials) return S.type.exportTrials(S, records.filter(r => /\/t\d+$/.test(r.key)), byCode, codes);
  return records.filter(r => /\/t\d+$/.test(r.key)).map(r => trialRow(S, r, byCode[r.code], c));
}

// CSV cells: quoted when needed; text a spreadsheet would run as a formula is neutralized.
export const csvCell = v => {
  let s = Array.isArray(v) ? v.join('|') : String(v ?? '');
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-?\d+(\.\d+)?$/.test(s))) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export const FIRST_COLUMNS = ['code', 'condition', 'test', 'label', 'self_signup', 'session', 'trial_index'];
export function toCsv(rows, first = []) {
  const cols = [...first.filter(c => rows.some(r => c in r))];
  for (const r of rows) for (const c of Object.keys(r)) if (!cols.includes(c)) cols.push(c);
  return [cols.map(csvCell).join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n') + '\n';
}
export async function exportCsv(S, only) { return toCsv(await exportRows(S, 'trials', only ? [only] : null), FIRST_COLUMNS); }
export async function exportSurveyCsv(S, only) { return toCsv(await exportRows(S, 'surveys', only ? [only] : null), FIRST_COLUMNS.slice(0, 6)); }

export async function deleteParticipant(S, id) {
  const store = S.store, p = await store.get(pKey(id));
  if (!p) return { error: 'not_found', status: 404 };
  const keys = (await Promise.all(['data', 'raw', 'plans', 'started', 'done', 'views'].map(k => store.list(`${k}/${p.code}/`)))).flat();
  // Hook: a study type may hold more keys for this participant (the economic game: matching, moves, payments).
  const extra = S.type.purgeParticipant ? await S.type.purgeParticipant(S, p) : [];
  for (const [, pl] of await getMany(store, keys.filter(k => k.startsWith('plans/')))) if (pl && pl.latin) extra.push(markerKey(p, pl.session, pl.latin.row));   // frees the Latin-square row
  await deleteKeys(store, keys.concat(extra, [`consent/${p.code}`, `cond/${p.condition}/${p.code}`, `cond-test/${p.condition}/${p.code}`, contactKey(p.code), `screenout/${p.code}`]));
  await store.delete(pKey(p.code));
  return { ok: true, code: p.code, condition: p.condition, test: !!p.test, extraKeys: extra, records: keys.filter(k => k.startsWith('data/')).length };
}

export async function deleteTestParticipants(S) {
  let participants = 0, records = 0; const deleted = [];
  for (const [, p] of await getMany(S.store, await S.store.list('participants/'))) {
    if (p && p.test) { const r = await deleteParticipant(S, p.code); participants++; records += r.records || 0; deleted.push({ code: p.code, condition: p.condition, extraKeys: r.extraKeys || [] }); }
  }
  return { ok: true, participants, records, deleted };
}

export async function setTest(S, id, test) {
  const u = await update(S.store, pKey(id), d => { d.test = !!test; });
  if (u.error) return u;
  const p = u.value;   // move the assignment marker so real and test participants are balanced separately
  await S.store.delete(`${test ? 'cond' : 'cond-test'}/${p.condition}/${p.code}`);
  await S.store.set(`${test ? 'cond-test' : 'cond'}/${p.condition}/${p.code}`, { at: Date.now() });
  if (!p.test) await lockStructure(S, await getContent(S.store, S.type));   // a test participant made real locks the structure
  return { ok: true, code: p.code, test: p.test };
}

// Extra-credit list: every email with completion. Kept out of the research exports.
export async function exportCredit(S, now = Date.now()) {
  const c = await getContent(S.store, S.type), keys = await S.store.list('contact/');
  const contacts = await getMany(S.store, keys);
  const people = Object.fromEntries((await getMany(S.store, keys.map(k => pKey(k.slice(8))))).map(([k, v]) => [k.slice(13), v]));
  const pairs = contacts.filter(([k, ct]) => ct && people[k.slice(8)]);
  const progs = await inBatches(pairs, 20, ([k]) => progressOf(S, people[k.slice(8)]));
  const rows = pairs.map(([k, ct], j) => {
    const p = people[k.slice(8)], prog = progs[j], total = totalFor(S, p, c, prog), st = status(p, now, total, prog.completed), last = prog.completed.slice(-1)[0];
    return { email: ct.email || '', ...(ct.panelId ? { panel_id: ct.panelId } : {}), sessions_completed: st.completed, total_sessions: total, finished: st.finished ? 1 : 0,
      last_session_completed: last ? new Date(last.completedAt).toISOString() : '', first_seen: new Date(ct.firstSeenAt || ct.addedAt || p.createdAt).toISOString(), label: p.label || '', test: p.test ? 1 : 0 };
  });
  return toCsv(rows.sort((a, b) => (a.email || a.panel_id || '').localeCompare(b.email || b.panel_id || '')), ['email', 'panel_id']);   // panel_id only when someone came from a panel
}
