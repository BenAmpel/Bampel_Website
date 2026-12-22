// CCAIR Behavioral Lab: optional behavior measures. Every one is off until a researcher turns it on for a study.
//   content.measures: { on: { key: true }, consent: { key: 'line shown on the consent page' }, minAnswerMs }
//                     (left out of the saved content while nothing is on)
//   participant.measures, consent/{id}.measures: the measures whose lines this participant saw and agreed to
//   data/{id}/s{n}/t{i} data.m, data/{id}/s{n}/survey-{kind} m: summaries made when the record was saved (needsConsent only)
// Two kinds. "Captured" measures (needsConsent) are summaries of behavior: made and stored only for participants whose
// consent lists them. The others are worked out at export from answers and times the study keeps anyway.
// A measure that was not made is blank in the exports, never 0.

import { trajectoryMetrics } from './trajectory.mjs';

export const MEASURES_VERSION = 1;
const ITEM_TYPES = ['alert-triage', 'smishing', 'vignettes', 'multimodal', 'chatbot', 'quiz'];
const EVERY = [...ITEM_TYPES, 'reaction', 'game'];
export const PAUSE_MS = 2000, JUMP_CHARS = 20, RETURN_MS = 10000, MIN_CLASS = 5, MIN_TRIALS = 10, MIN_EZ = 20;

export const CATALOG = [
  { key: 'answerChanges', label: 'Changes of mind', types: ['alert-triage', 'vignettes', 'chatbot', 'multimodal'], needsConsent: false,
    help: 'How often an answer was changed before it was submitted, and whether the person came back to an earlier answer.',
    consent: 'We record when you change an answer before you submit it.',
    trials: [['m_answer_changes', 'integer', 'Times a choice or rating was changed after it was first given (the same answer clicked again does not count).'], ['m_answers_changed', 'integer', 'Questions whose choice or rating was changed at least once.'],
      ['m_answers_returned', 'integer', 'Changed questions that ended on the answer given first.'], ['m_judgment_change', 'category', 'First to final judgment (alert triage with both).', 'none; to_right; to_wrong', ['alert-triage']]] },
  { key: 'evidenceOrder', label: 'Order of evidence', types: ['alert-triage'], needsConsent: false,
    help: 'Which evidence was opened first and last, and how long it took to reach evidence that disagrees with the AI.',
    consent: 'We record which pieces of information you open, in what order, and for how long.',
    trials: [['m_first_open_ms', 'ms', 'Time from the start of the item to the first panel opened.'], ['m_first_conflict_ms', 'ms', 'Time to the first panel opened that disagrees with the AI verdict (blank = none opened, or no AI).'],
      ['m_first_panel_right', 'binary', 'The first panel opened points to the correct answer (blank = neutral panel, or none opened).', '0 = no; 1 = yes'], ['m_last_panel_right', 'binary', 'The last panel opened points to the correct answer (blank = neutral panel, or none opened).', '0 = no; 1 = yes'],
      ['m_opens_before_ai', 'integer', 'Panels opened before the AI verdict appeared (blank = no AI verdict was shown).']] },
  { key: 'signalDetection', label: 'Detection skill and calibration', types: ['alert-triage', 'smishing'], needsConsent: false,
    help: 'Separates how well a person tells threats from safe items (d\') from how ready they are to call something a threat (c), and compares confidence with accuracy.',
    consent: 'We compare your answers with the correct answers.',
    wide: [['m_sdt_hits', 'integer', 'Threats handled as threats (alert triage: final judgment malicious; messages: ignored instead of opened).'], ['m_sdt_misses', 'integer', 'Threats handled as safe.'], ['m_sdt_fa', 'integer', 'Safe items handled as threats.'], ['m_sdt_cr', 'integer', 'Safe items handled as safe.'],
      ['m_sdt_dprime', 'number', `Sensitivity d', with 0.5 added to each count and 1 to each total. Blank with fewer than ${MIN_CLASS} threats or ${MIN_CLASS} safe items.`], ['m_sdt_c', 'number', 'Criterion c (below 0 = leans toward calling items threats). Blank as for d\'.'],
      ['m_cal_n', 'integer', 'Items with both an answer and a confidence (messages: a suspicion rating).'], ['m_conf_mean', 'number', 'Mean confidence, 0 to 1.', '', ['alert-triage']], ['m_accuracy', 'number', 'Share of those items answered correctly.', '', ['alert-triage']],
      ['m_overconfidence', 'number', 'm_conf_mean minus m_accuracy (above 0 = overconfident).', '', ['alert-triage']], ['m_brier', 'number', 'Mean squared distance between the stated probability and the outcome (0 = perfect). Alert triage: confidence that the final judgment is correct. Messages: rated suspicion that the message is a scam.']] },
  { key: 'attention', label: 'Attention and careless answering', types: EVERY, needsConsent: true,
    help: 'Time on each survey page, runs of identical ratings, and the share of items answered faster than a time you set. Page times need consent; the rest uses answers and times already saved. These columns never screen anyone out.',
    consent: 'We record how long you spend on each page of questions.',
    surveys: [['m_page_ms', 'list', 'Time each survey page was open and visible, in ms (| separated, in page order).'], ['m_ms_per_question', 'ms', 'Total visible page time divided by the number of answers given.'],
      ['m_longstring', 'integer', 'Longest run of identical answers to consecutive rating questions and matrix rows, in the order shown (unanswered ones are skipped). Blank with fewer than 2 ratings.'], ['m_longstring_of', 'integer', 'Rating answers that run was taken from.']],
    wide: [['m_rte_n', 'integer', 'Items with a recorded time, used for m_rte.', '', ITEM_TYPES], ['m_rte', 'number', 'Response-time effort: share of items whose time (trial_ms) is at or above the study\'s threshold.', '', ITEM_TYPES]] },
  { key: 'typing', label: 'Typing rhythm', types: ITEM_TYPES, needsConsent: true,
    help: 'Bursts, pauses and deletions while writing answers. Works from key timing and key category; no characters are stored for it.',
    consent: 'We study pauses and bursts in your typing. We keep summary measures of the timing, not a list of the keys you pressed.',
    trials: [['m_type_keys', 'integer', 'Keys pressed in text boxes (letters, spaces, Enter and deletions; held keys count once). Blank = nothing typed.'], ['m_type_bursts', 'integer', `Typing bursts (a pause of ${PAUSE_MS / 1000} seconds or more starts a new one).`], ['m_type_burst_len', 'number', 'Mean keys per burst.'],
      ['m_type_pause_ms', 'ms', 'Median pause between bursts (blank = one burst).'], ['m_type_pause_total_ms', 'ms', 'All pauses between bursts added up.'], ['m_type_deletion_rate', 'number', 'Share of those keys that were Backspace or Delete.'], ['m_type_first_ms', 'ms', 'Time from the start of the item to the first key.']] },
  { key: 'reading', label: 'Reading time by paragraph', types: ITEM_TYPES, needsConsent: true,
    help: 'How long each paragraph was on screen. It shows what could be read, not what was read.',
    consent: 'We record which parts of a page are visible on your screen and for how long.',
    trials: [['m_read', 'list', 'Time each paragraph was in view (half of it, or half the window), in ms (| separated, in the order they appeared). Paragraphs in view together are both counted.'], ['m_read_ms', 'ms', 'Those times added up.'], ['m_read_blocks', 'integer', 'Paragraphs measured (40 characters or more).']] },
  { key: 'mouse', label: 'Mouse path to the answer', types: ITEM_TYPES, needsConsent: true,
    help: 'How direct the mouse path to the first answer was. This is an approach path on a normal page, not a start-button mouse-tracking task, so compare it only between items with the same layout. Blank on touch screens.',
    consent: 'We study the path your mouse takes toward an answer.',
    trials: [['m_mouse_mad', 'number', 'Largest distance from the straight line, as a share of its length (signed).'], ['m_mouse_auc', 'number', 'Area between the path and the straight line, divided by its length squared (signed).'], ['m_mouse_flips', 'integer', 'Changes of left-right direction.'],
      ['m_mouse_init_ms', 'ms', 'Time from the start of the path until the mouse had moved more than 4 pixels.'], ['m_mouse_move_ms', 'ms', 'Time from then to the click.'], ['m_mouse_samples', 'integer', 'Positions the path is based on (about one every 50 ms while moving).']] },
  { key: 'outsideHelp', label: 'Signs of outside help', types: ITEM_TYPES, needsConsent: true,
    help: 'Pastes, text that appears in one step, and time away from the page. Each count has innocent causes (dictation, autocorrect, a notification), so there is no combined score and no one is flagged or screened out by it.',
    consent: 'We look for signs that answers were pasted or written with other tools, such as an AI assistant. A sign alone will not affect your payment.',
    trials: [['m_help_pastes', 'integer', 'Pastes into the page.'], ['m_help_paste_chars', 'integer', 'Characters pasted.'], ['m_help_inserted_chars', 'integer', `Characters that appeared ${JUMP_CHARS} or more at a time without a paste (dictation, dropped text, a browser tool).`],
      ['m_help_away_n', 'integer', 'Times the tab was hidden or the window lost focus.'], ['m_help_away_ms', 'ms', 'Time away in total.'], ['m_help_insert_after_away', 'integer', `Pastes or insertions within ${RETURN_MS / 1000} seconds of coming back.`]] },
  { key: 'variability', label: 'Consistency of response times', types: ['reaction', 'smishing', 'alert-triage'], needsConsent: false,
    help: 'Spread of response times, lapses, and slowing down after an error.',
    consent: 'We study how steady your response times are.',
    wide: [['m_rt_n', 'integer', 'Items with a response time (practice left out). Alert triage: time to the first judgment. Messages: time to opening or ignoring.'], ['m_rt_mean', 'ms', `Mean response time. This and the next measures are blank with fewer than ${MIN_TRIALS} times.`], ['m_rt_sd', 'ms', 'Standard deviation of response time (n - 1).'], ['m_rt_cv', 'number', 'm_rt_sd divided by m_rt_mean.'],
      ['m_rt_lapse_share', 'number', 'Share of items with no response, or slower than the person\'s median + 3 x 1.4826 x median absolute deviation.'], ['m_post_error_slowing', 'ms', `Mean difference between the response times just after and just before an error, where the items on both sides were correct. Blank with fewer than ${MIN_CLASS} such errors.`]] },
  { key: 'driftDiffusion', label: 'Speed and accuracy model (EZ)', types: ['reaction'], needsConsent: false,
    help: 'Splits speed and accuracy into evidence quality (v), caution (a) and time for everything else (Ter) with the EZ-diffusion equations. Two-choice tasks only (flanker), at least 20 answers.',
    consent: 'We use the speed and accuracy of your answers in a model of how decisions are made.',
    wide: [['m_ez_n', 'integer', 'Answers used (practice, timeouts and times under 200 ms left out).'], ['m_ez_v', 'number', `Drift rate (scaling s = 0.1). Blank with fewer than ${MIN_EZ} answers, fewer than ${MIN_TRIALS} correct, or a four-choice task.`], ['m_ez_a', 'number', 'Boundary separation (s = 0.1).'], ['m_ez_ter', 'number', 'Non-decision time in seconds. An estimate below 0 means the model does not fit.']] }
];
const BY_KEY = Object.fromEntries(CATALOG.map(m => [m.key, m]));
export const MIN_ANSWER = { def: 3000, lo: 300, hi: 60000 };

// ---------- settings ----------
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const appliesTo = (m, typeId) => m.types.includes(typeId);
export const catalogFor = typeId => CATALOG.filter(m => appliesTo(m, typeId)).map(({ key, label, help, consent, needsConsent }) => ({ key, label, help, consent, needsConsent, ...(key === 'attention' && ITEM_TYPES.includes(typeId) ? { threshold: MIN_ANSWER } : {}) }));
export const enabledMeasures = (c, typeId) => CATALOG.filter(m => c?.measures?.on?.[m.key] === true && appliesTo(m, typeId)).map(m => m.key);
export const consentLineOf = (c, key) => { const t = c?.measures?.consent?.[key]; return typeof t === 'string' && t.trim() ? t.trim() : BY_KEY[key].consent; };
// What a browser may see: the measures that are on and their consent lines.
export const publicMeasures = (c, typeId) => enabledMeasures(c, typeId).map(key => ({ key, line: consentLineOf(c, key) }));
// The settings as saved: nothing at all while every measure is off, so such a study's content and design file do not change.
export function tidyMeasures(m) {
  if (!isObj(m)) return undefined;
  const on = Object.fromEntries(CATALOG.filter(x => m.on?.[x.key] === true).map(x => [x.key, true]));
  if (!Object.keys(on).length) return undefined;
  const consent = Object.fromEntries(Object.entries(isObj(m.consent) ? m.consent : {}).filter(([k, v]) => Object.hasOwn(BY_KEY, k) && typeof v === 'string' && v.trim() && v.trim() !== BY_KEY[k].consent).map(([k, v]) => [k, v.trim()]));
  return { on, ...(Object.keys(consent).length ? { consent } : {}), ...(m.minAnswerMs != null && m.minAnswerMs !== MIN_ANSWER.def ? { minAnswerMs: m.minAnswerMs } : {}) };
}
export function validateMeasures(c, typeId, e) {
  const m = c?.measures;
  if (m == null) return;
  if (!isObj(m) || (m.on != null && !isObj(m.on)) || (m.consent != null && !isObj(m.consent))) { e.push('Behavior measures settings are not valid.'); return; }
  for (const [k, v] of Object.entries(m.on || {})) {
    if (!Object.hasOwn(BY_KEY, k)) e.push(`Behavior measures: "${String(k).slice(0, 40)}" is not a measure.`);
    else if (typeof v !== 'boolean') e.push(`Behavior measures: "${BY_KEY[k].label}" must be on or off.`);
    else if (v && !appliesTo(BY_KEY[k], typeId)) e.push(`Behavior measures: "${BY_KEY[k].label}" does not work with this kind of study.`);
  }
  for (const [k, v] of Object.entries(m.consent || {})) if (Object.hasOwn(BY_KEY, k) && v != null && (typeof v !== 'string' || v.length > 600)) e.push(`Behavior measures: the consent line for "${BY_KEY[k].label}" must be text of at most 600 characters.`);
  if (m.minAnswerMs != null && !(Number.isInteger(m.minAnswerMs) && m.minAnswerMs >= MIN_ANSWER.lo && m.minAnswerMs <= MIN_ANSWER.hi)) e.push(`Behavior measures: the fastest believable answer must be a whole number of ms from ${MIN_ANSWER.lo} to ${MIN_ANSWER.hi}.`);
  if (!Object.values(m.on || {}).some(v => v === true)) return;
  const names = new Set(CATALOG.flatMap(x => (x.surveys || []).concat(x.trials || []).map(r => r[0])));
  for (const q of [...(c.survey?.pre || []), ...(c.survey?.post || [])]) for (const id of [q?.id, ...(q?.rows || []).map(r => r?.id)]) if (names.has(id)) e.push(`"${id}" is the name of a behavior measure column; choose another variable name.`);
}

// ---------- consent ----------
// Measures a participant agreed to: the ones that are on and whose lines the browser says it showed.
export const consentedMeasures = (c, typeId, shown) => (Array.isArray(shown) ? enabledMeasures(c, typeId).filter(k => shown.includes(k)) : []);
// Captured measures to make for this participant now. No list in the consent = none.
export const activeMeasures = (c, typeId, p) => (Array.isArray(p?.measures) ? enabledMeasures(c, typeId).filter(k => BY_KEY[k].needsConsent && p.measures.includes(k)) : []);

// ---------- numbers ----------
const fin = v => typeof v === 'number' && Number.isFinite(v);
const rnd = (v, d = 4) => { const x = Math.round(v * 10 ** d) / 10 ** d; return x === 0 ? 0 : x; };
const sum = a => a.reduce((n, x) => n + x, 0), mean = a => sum(a) / a.length;
export function median(a) { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }
const variance = a => { const m = mean(a); return sum(a.map(x => (x - m) ** 2)) / (a.length - 1); };
// Inverse of the normal distribution function (Wichura 1988, algorithm AS 241, PPND16).
export function probit(p) {
  if (!(p > 0 && p < 1)) return NaN;
  const poly = (c, x) => c.reduceRight((s, k) => s * x + k, 0), q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return q * poly([3.3871328727963666080, 133.14166789178437745, 1971.5909503065514427, 13731.693765509461125, 45921.953931549871457, 67265.770927008700853, 33430.575583588128105, 2509.0809287301226727], r)
      / poly([1, 42.313330701600911252, 687.18700749205790830, 5394.1960214247511077, 21213.794301586595867, 39307.895800092710610, 28729.085735721942674, 5226.4952788528545610], r);
  }
  let r = Math.sqrt(-Math.log(q < 0 ? p : 1 - p)), v;
  if (r <= 5) {
    r -= 1.6;
    v = poly([1.42343711074968357734, 4.63033784615654529590, 5.76949722146069140550, 3.64784832476320460504, 1.27045825245236838258, 0.241780725177450611770, 0.0227238449892691845833, 7.74545014278341407640e-4], r)
      / poly([1, 2.05319162663775882187, 1.67638483018380384940, 0.689767334985100004550, 0.148103976427480074590, 0.0151986665636164571966, 5.47593808499534494600e-4, 1.05075007164441684324e-9], r);
  } else {
    r -= 5;
    v = poly([6.65790464350110377720, 5.46378491116411436990, 1.78482653991729133580, 0.296560571828504891230, 0.0265321895265761230930, 0.00124266094738807843860, 2.71155556874348757815e-5, 2.01033439929228813265e-7], r)
      / poly([1, 0.599832206555887937690, 0.136929880922735805310, 0.0148753612908506148525, 7.86869131145613259100e-4, 1.84631831751005468180e-5, 1.42151175831644588870e-7, 2.04426310338993978564e-15], r);
  }
  return q < 0 ? -v : v;
}

// ---------- captured: summaries of one item's event log ----------
// The browser sends the log, so nothing in it is trusted: only finite times are used, and only numbers and counts come out.
const cleanEvents = raw => (Array.isArray(raw) ? raw : []).slice(0, 200000).filter(e => e && typeof e === 'object' && typeof e.type === 'string' && fin(e.t) && e.t >= 0);
const startOf = ev => (ev.find(e => e.type === 'item_begin') || ev[0]).t;
const targetOf = e => (typeof e.target === 'string' ? e.target : '');
const lenOf = e => (Number.isInteger(e.len) && e.len >= 0 && e.len <= 1e6 ? e.len : null);
const TYPED = new Set(['char', 'space', 'enter', 'backspace', 'delete']);

// Boxes that take text: the browser names the kind of edit there. A box marked data-no-capture has no length and is left out.
function textTargets(ev) {
  const yes = new Set(), no = new Set();
  for (const e of ev) if (e.type === 'input' && targetOf(e)) { if (e.len == null) no.add(targetOf(e)); else if (typeof e.inputType === 'string' && e.inputType) yes.add(targetOf(e)); }
  no.forEach(t => yes.delete(t));
  return { yes, no };
}
export function typingSummary(raw) {
  const ev = cleanEvents(raw), boxes = textTargets(ev).yes;
  const keys = ev.filter(e => e.type === 'key_down' && e.repeat !== true && TYPED.has(e.k) && boxes.has(targetOf(e)));
  if (!keys.length) return null;
  const pauses = [];
  for (let i = 1; i < keys.length; i++) { const gap = keys[i].t - keys[i - 1].t; if (gap >= PAUSE_MS) pauses.push(gap); }
  return { keys: keys.length, bursts: pauses.length + 1, burstLen: rnd(keys.length / (pauses.length + 1), 2), ...(pauses.length ? { pauseMs: Math.round(median(pauses)) } : {}), pauseTotalMs: Math.round(sum(pauses)),
    deletionRate: rnd(keys.filter(e => e.k === 'backspace' || e.k === 'delete').length / keys.length), firstMs: Math.max(0, Math.round(keys[0].t - startOf(ev))) };
}
export function mouseSummary(raw) {
  const ev = cleanEvents(raw), at = e => fin(e.x) && fin(e.y), downs = ev.map((e, i) => [e, i]).filter(([e]) => e.type === 'down' && at(e));
  const answer = ev.findIndex(e => e.type === 'answer' && e.field !== 'ai_shown' && e.value != null);
  let end;
  if (answer >= 0) { end = downs.findLast(([, i]) => i < answer); if (!end || ev[answer].t - end[0].t > 1000) return null; }   // answered with the keyboard, or by something else
  else if (ev.some(e => e.type === 'answer')) return null;
  else end = downs.at(-1);
  if (!end || end[0].pt !== 'mouse') return null;
  const before = downs.findLast(([, i]) => i < end[1]), path = [];
  if (before) { if (before[0].pt !== 'mouse') return null; path.push([before[0].x, before[0].y, before[0].t]); }
  for (let i = before ? before[1] + 1 : 0; i < end[1]; i++) { const e = ev[i]; if (e.type === 'move' && at(e)) { if (e.pt !== 'mouse') return null; path.push([e.x, e.y, e.t]); } }
  path.push([end[0].x, end[0].y, end[0].t]);
  if (path.length < 4 || Math.hypot(end[0].x - path[0][0], end[0].y - path[0][1]) < 20) return null;
  const m = trajectoryMetrics(path);
  return m ? { mad: m.mad, auc: m.auc, flips: m.xFlips, initMs: Math.round(m.initMs), moveMs: Math.round(m.moveMs), samples: m.samples } : null;
}
export function helpSummary(raw) {
  const ev = cleanEvents(raw);
  if (!ev.length) return null;
  const { yes, no } = textTargets(ev), last = new Map(), out = { pastes: 0, pasteChars: 0, insertedChars: 0, awayN: 0, awayMs: 0, insertAfterAway: 0 };
  let hidden = false, blurred = false, since = null, back = null, end = ev[0].t;
  const move = t => { const away = hidden || blurred; if (away && since == null) { since = t; out.awayN++; } else if (!away && since != null) { out.awayMs += Math.max(0, t - since); since = null; back = t; } };
  const inserted = t => { if (back != null && t - back <= RETURN_MS) out.insertAfterAway++; };
  ev.forEach((e, i) => {
    end = Math.max(end, e.t);
    if (e.type === 'hidden') { hidden = true; move(e.t); }
    else if (e.type === 'visible') { hidden = false; move(e.t); }
    else if (e.type === 'window_blur') { blurred = true; move(e.t); }
    else if (e.type === 'window_focus') { blurred = false; move(e.t); }
    else if (e.type === 'paste' && !no.has(targetOf(e))) { out.pastes++; out.pasteChars += lenOf(e) ?? 0; inserted(e.t); }
    else if (e.type === 'input') {
      const box = targetOf(e), len = lenOf(e), kind = typeof e.inputType === 'string' ? e.inputType : '';
      if (len == null || no.has(box)) return;
      // A script that fills a box names no kind of edit; the typed answer logged with it (a length, no value) shows it is text.
      const next = kind || yes.has(box) ? null : ev.slice(i + 1, i + 4).find(x => x.type === 'answer');
      if (!kind && !yes.has(box) && !(next && lenOf(next) != null && next.t - e.t <= 1000)) return;
      const first = !last.has(box), grew = len - (last.get(box) ?? 0);
      last.set(box, len);
      // The box may open with a restored draft, so ordinary typing as the first change says nothing about its size.
      if (grew < JUMP_CHARS || /^(insertFromPaste|delete|history)/.test(kind) || (first && kind === 'insertText')) return;
      out.insertedChars += grew; inserted(e.t);
    }
  });
  if (since != null) out.awayMs += Math.max(0, end - since);
  out.awayMs = Math.round(out.awayMs);
  return out;
}
const msList = (v, max) => (Array.isArray(v) && v.length && v.length <= max && v.every(x => fin(x) && x >= 0 && x <= 864e5) ? v.map(Math.round) : null);
// data.m of a trial record: only the measures that are on, fit the study and were agreed to.
export function captureTrial(active, data) {
  const m = {};
  const put = (key, make) => { if (active.includes(key)) { const v = make(); if (v) m[key] = v; } };
  put('typing', () => typingSummary(data?.rawEvents));
  put('mouse', () => mouseSummary(data?.rawEvents));
  put('outsideHelp', () => helpSummary(data?.rawEvents));
  put('reading', () => msList(data?.reading, 200));
  return Object.keys(m).length ? { v: MEASURES_VERSION, ...m } : null;
}
export function captureSurvey(active, pages) {
  const ms = active.includes('attention') ? msList(pages, 200) : null;
  return ms ? { v: MEASURES_VERSION, pages: ms } : null;
}

// ---------- export: one trial ----------
const RATED = ['scale', 'choice', 'select', 'confidence'];
function changesOf(r, c, typeId) {
  const d = r.data || {};
  if (!Array.isArray(d.answerLog)) return {};
  const ids = new Set((Array.isArray(c?.questions) ? c.questions : []).filter(q => RATED.includes(q?.type)).map(q => q.id));
  const counts = n => ids.has(n) || (typeId === 'alert-triage' && /(^|_)(judgment|confidence)$/.test(n)) || (typeId === 'multimodal' && n === 'decision');
  const by = new Map();
  for (const a of d.answerLog) if (typeof a?.name === 'string' && counts(a.name) && a.value != null && typeof a.value !== 'object') {
    const v = String(a.value), seq = by.get(a.name) || by.set(a.name, []).get(a.name);
    if (seq.at(-1) !== v) seq.push(v);
  }
  const seqs = [...by.values()], changed = seqs.filter(s => s.length > 1);
  return { m_answer_changes: sum(seqs.map(s => s.length - 1)), m_answers_changed: changed.length, m_answers_returned: changed.filter(s => s[0] === s.at(-1)).length };
}
function judgmentChange(r) {
  const a = r.data?.initial?.judgment, b = r.data?.final?.judgment;
  return a && b ? (a === b ? 'none' : b === r.alert?.truth ? 'to_right' : 'to_wrong') : '';
}
function evidenceOf(r) {
  const opens = r.data?.evidence?.opens, panels = r.alert?.panels, row = {};
  if (!Array.isArray(opens) || !Array.isArray(panels)) return row;
  const list = opens.filter(o => fin(o?.atMs)).sort((a, b) => a.atMs - b.atMs), says = o => panels.find(x => x.key === o?.panel)?.supports;
  const right = o => { const s = says(o); return !s || s === 'neutral' ? '' : Number(s === r.alert.truth); };
  row.m_first_open_ms = list[0]?.atMs ?? '';
  const against = r.ai ? list.find(o => { const s = says(o); return s && s !== 'neutral' && s !== r.ai.verdict; }) : null;
  row.m_first_conflict_ms = against?.atMs ?? '';
  row.m_first_panel_right = right(list[0]); row.m_last_panel_right = right(list.at(-1));
  row.m_opens_before_ai = r.ai && fin(r.data.aiShownAtMs) ? list.filter(o => o.atMs < r.data.aiShownAtMs).length : '';
  return row;
}
const FROM = {   // stored summary -> columns
  typing: x => ({ m_type_keys: x.keys, m_type_bursts: x.bursts, m_type_burst_len: x.burstLen, m_type_pause_ms: x.pauseMs, m_type_pause_total_ms: x.pauseTotalMs, m_type_deletion_rate: x.deletionRate, m_type_first_ms: x.firstMs }),
  reading: x => ({ m_read: x.join('|'), m_read_ms: sum(x), m_read_blocks: x.length }),
  mouse: x => ({ m_mouse_mad: x.mad, m_mouse_auc: x.auc, m_mouse_flips: x.flips, m_mouse_init_ms: x.initMs, m_mouse_move_ms: x.moveMs, m_mouse_samples: x.samples }),
  outsideHelp: x => ({ m_help_pastes: x.pastes, m_help_paste_chars: x.pasteChars, m_help_inserted_chars: x.insertedChars, m_help_away_n: x.awayN, m_help_away_ms: x.awayMs, m_help_insert_after_away: x.insertAfterAway })
};
const columnsOf = (file, c, typeId) => enabledMeasures(c, typeId).flatMap(k => (BY_KEY[k][file] || []).filter(r => !r[4] || r[4].includes(typeId)).map(r => ({ key: k, row: r })));
const fill = (file, c, typeId, values) => Object.fromEntries(columnsOf(file, c, typeId).map(({ row: [name] }) => [name, values[name] ?? '']));
export function trialMeasures(typeId, r, c) {
  const on = enabledMeasures(c, typeId);
  if (!on.length || !columnsOf('trials', c, typeId).length) return {};
  const v = {}, m = r.data?.m || {};
  if (on.includes('answerChanges')) Object.assign(v, changesOf(r, c, typeId), typeId === 'alert-triage' ? { m_judgment_change: judgmentChange(r) } : {});
  if (on.includes('evidenceOrder')) Object.assign(v, evidenceOf(r));
  for (const k of Object.keys(FROM)) if (on.includes(k) && m[k]) Object.assign(v, FROM[k](m[k]));
  return fill('trials', c, typeId, v);
}

// ---------- export: one survey ----------
export function longstring(values) {
  let best = 0, run = 0, prev;
  for (const v of values) { run = v === prev ? run + 1 : 1; prev = v; best = Math.max(best, run); }
  return best;
}
export function surveyMeasures(typeId, r, c) {
  if (!enabledMeasures(c, typeId).includes('attention')) return {};
  const v = {}, items = (c.survey?.[r.kind] || []).filter(q => q && q.type !== 'info'), shown = r.shown?.questions, data = r.data || {};
  if (Array.isArray(shown)) { const at = q => { const i = shown.indexOf(q.id); return i < 0 ? 1e6 : i; }; items.sort((a, b) => at(a) - at(b)); }
  const given = id => Object.hasOwn(data, id) && data[id] != null && data[id] !== '' && typeof data[id] !== 'object';
  const ids = items.flatMap(q => (q.type === 'matrix' ? (q.rows || []).map(x => x.id) : q.type === 'scale' || q.type === 'confidence' ? [q.id] : [])).filter(given);
  if (ids.length > 1) { v.m_longstring = longstring(ids.map(id => String(data[id]))); v.m_longstring_of = ids.length; }
  const pages = r.m?.pages;
  if (Array.isArray(pages)) {
    const n = items.flatMap(q => (q.type === 'matrix' ? (q.rows || []).map(x => x.id) : [q.id])).filter(id => Object.hasOwn(data, id) && data[id] != null && data[id] !== '').length;
    v.m_page_ms = pages.join('|'); v.m_ms_per_question = n ? Math.round(sum(pages) / n) : '';
  }
  return fill('surveys', c, typeId, v);
}

// ---------- export: one participant ----------
// Each scored item: is it a threat, was it handled as one, and how sure the person was.
function decisions(typeId, recs) {
  if (typeId === 'alert-triage') return recs.filter(r => r.alert?.truth && r.data?.final?.judgment).map(r => { const j = r.data.final.judgment, k = r.data.final.confidence;
    return { threat: r.alert.truth === 'malicious', said: j === 'malicious', correct: j === r.alert.truth, conf: fin(k) ? k / 100 : null }; });
  return recs.filter(r => r.kind !== 'comp' && !r.practice && r.trueLabel).map(r => { const first = (r.data?.events || []).find(e => e.e === 'link_tap' || e.e === 'ignore'), k = r.data?.probe, threat = r.trueLabel === 'smishing';
    return { threat, said: first ? first.e === 'ignore' : null, prob: fin(k) ? k / 100 : null }; });
}
export function sdt(h, m, f, cr) {
  const s = h + m, n = f + cr;
  if (s < MIN_CLASS || n < MIN_CLASS) return {};
  const zh = probit((h + 0.5) / (s + 1)), zf = probit((f + 0.5) / (n + 1));
  return { m_sdt_dprime: rnd(zh - zf, 6), m_sdt_c: rnd(-(zh + zf) / 2, 6) };
}
function detection(typeId, recs) {
  const D = decisions(typeId, recs);
  if (!D.length) return {};
  const J = D.filter(x => x.said != null), n = (t, s) => J.filter(x => x.threat === t && x.said === s).length;
  const h = n(true, true), m = n(true, false), f = n(false, true), cr = n(false, false), v = { m_sdt_hits: h, m_sdt_misses: m, m_sdt_fa: f, m_sdt_cr: cr, ...sdt(h, m, f, cr) };
  if (typeId === 'alert-triage') {
    const K = D.filter(x => x.conf != null); v.m_cal_n = K.length;
    if (K.length) { const cm = mean(K.map(x => x.conf)), acc = mean(K.map(x => Number(x.correct))); Object.assign(v, { m_conf_mean: rnd(cm, 6), m_accuracy: rnd(acc, 6), m_overconfidence: rnd(cm - acc, 6), m_brier: rnd(mean(K.map(x => (x.conf - Number(x.correct)) ** 2)), 6) }); }
  } else { const K = D.filter(x => x.prob != null); v.m_cal_n = K.length; if (K.length) v.m_brier = rnd(mean(K.map(x => (x.prob - Number(x.threat)) ** 2)), 6); }
  return v;
}
// One response time per item, in the order taken. ok: true, false, or null when nothing was answered or it cannot be scored.
function responses(typeId, recs) {
  const ms = v => (fin(v) && v > 0 ? v : null);
  if (typeId === 'reaction') return recs.filter(r => r.stim && !r.stim.practice).map(r => { const d = r.data || {}, rt = d.timedOut || d.response == null ? null : ms(d.rtMs); return { s: r.session, i: r.index, rt, ok: rt == null ? null : d.response === r.stim.target }; });
  if (typeId === 'smishing') return recs.filter(r => r.kind !== 'comp' && !r.practice).map(r => { const e = (r.data?.events || []).find(x => x.e === 'link_tap' || x.e === 'ignore'); return { s: r.session, i: r.index, rt: ms(e?.ms), ok: e && r.trueLabel ? (e.e === 'ignore') === (r.trueLabel === 'smishing') : null }; });
  return recs.filter(r => r.alert).map(r => { const d = r.data || {}, x = d.initial?.judgment ? d.initial : d.final; return { s: r.session, i: r.index, rt: ms(x?.rtMs), ok: x?.judgment ? x.judgment === r.alert.truth : null }; });
}
export function variabilityOf(list) {
  const R = [...list].sort((a, b) => a.s - b.s || a.i - b.i), t = R.filter(x => x.rt != null).map(x => x.rt), v = { m_rt_n: t.length };
  if (t.length < MIN_TRIALS) return v;
  const m = mean(t), sd = Math.sqrt(variance(t)), med = median(t), cut = med + 3 * 1.4826 * median(t.map(x => Math.abs(x - med)));
  Object.assign(v, { m_rt_mean: rnd(m, 2), m_rt_sd: rnd(sd, 2), m_rt_cv: rnd(sd / m, 6), m_rt_lapse_share: rnd(R.filter(x => x.rt == null || x.rt > cut).length / R.length, 6) });
  const diffs = [];
  for (let i = 1; i < R.length - 1; i++) { const [a, b, z] = [R[i - 1], R[i], R[i + 1]]; if (b.ok === false && a.ok && z.ok && a.s === z.s && a.i === b.i - 1 && z.i === b.i + 1 && a.rt != null && z.rt != null) diffs.push(z.rt - a.rt); }
  if (diffs.length >= MIN_CLASS) v.m_post_error_slowing = rnd(mean(diffs), 2);
  return v;
}
// EZ-diffusion: accuracy, and the mean and variance of correct response times in seconds. s is the scaling constant.
export function ez(pc, vrt, mrt, s = 0.1) {
  if (!(pc > 0 && pc < 1) || pc === 0.5 || !(vrt > 0)) return null;
  const L = Math.log(pc / (1 - pc)), x = L * (L * pc * pc - L * pc + pc - 0.5) / vrt, v = Math.sign(pc - 0.5) * s * x ** 0.25, a = s * s * L / v, y = -v * a / (s * s);
  return { v, a, ter: mrt - (a / (2 * v)) * (1 - Math.exp(y)) / (1 + Math.exp(y)) };
}
function drift(recs) {
  const two = recs.filter(r => r.paradigm === 'flanker');   // the equations are for two choices
  if (!two.length) return {};
  const R = responses('reaction', two).filter(x => x.rt != null && x.rt >= 200), ok = R.filter(x => x.ok).map(x => x.rt / 1000), v = { m_ez_n: R.length };
  if (R.length < MIN_EZ || ok.length < MIN_TRIALS) return v;
  const n = R.length;
  let pc = ok.length / n;   // accuracy of exactly 0.5 or 1 has no solution: moved by half an answer (Wagenmakers et al. 2007)
  if (pc === 1) pc = 1 - 1 / (2 * n); else if (pc === 0.5) pc = 0.5 + 1 / (2 * n);
  const e = ez(pc, variance(ok), mean(ok));
  return e ? { ...v, m_ez_v: rnd(e.v, 6), m_ez_a: rnd(e.a, 6), m_ez_ter: rnd(e.ter, 6) } : v;
}
export function participantMeasures(typeId, recs, c) {
  const on = enabledMeasures(c, typeId);
  if (!on.length || !columnsOf('wide', c, typeId).length) return {};
  const v = {};
  if (on.includes('signalDetection')) Object.assign(v, detection(typeId, recs));
  if (on.includes('variability')) Object.assign(v, variabilityOf(responses(typeId, recs)));
  if (on.includes('driftDiffusion')) Object.assign(v, drift(recs));
  if (on.includes('attention') && ITEM_TYPES.includes(typeId)) {
    const t = recs.filter(r => !r.practice).map(r => r.data?.traces?.durationMs).filter(fin), cut = c.measures.minAnswerMs ?? MIN_ANSWER.def;
    v.m_rte_n = t.length; if (t.length) v.m_rte = rnd(t.filter(x => x >= cut).length / t.length, 6);
  }
  return fill('wide', c, typeId, v);
}

// ---------- codebook ----------
export const measureCodebook = (file, c, typeId) => columnsOf(file, c, typeId).map(({ key, row }) => ({ row: [row[0], row[1], row[2], row[3] || ''], applies: file !== 'wide' && CAPTURED_COLUMNS.has(row[0]) ? 'participants who agreed to this measure' : 'everyone' }));
// Captured columns, which describe behavior and not answers: left out of the "answers only" downloads.
export const CAPTURED_COLUMNS = new Set(CATALOG.filter(m => m.needsConsent).flatMap(m => (m.trials || []).map(r => r[0])).concat('m_page_ms', 'm_ms_per_question'));
