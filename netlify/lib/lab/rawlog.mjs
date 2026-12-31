// The raw TraceLab event log on the server: what may be stored, how complete it arrived, and whether what is stored is still
// what arrived. Used when a trial is saved (engine.mjs, saveTrial) and again whenever a raw log is read, so logs stored by an
// earlier version are cleaned on the way out too.
//
// Typed text never belongs in the raw log. The rule is default-deny: an answer event keeps its value only when the question is
// a closed one in this participant's plan and the value is one of its possible answers, or when the field is one of the
// engine's own marks. Anything else keeps its length only. The answer itself is stored (and sealed) with the trial.
import { createHash } from 'node:crypto';
const jsonSize = v => { try { return JSON.stringify(v).length; } catch { return Infinity; } };

// Fields that study types record themselves. None of them can hold typed text.
const MARKS = /^(decision|(initial|final)_(judgment|confidence)|influential|ai_shown|clip_play|chat_(end|turn)|hp_\d+_\d+|word_\d+)$/;
const NUMERIC = /^-?\d{1,7}(\.\d{1,6})?$/;
// Every property a raw event may carry (static/lab/tracelab/tracelab.js). A new one has to be added here to be stored.
const TEXT_PROPS = new Set(['type', 'item', 'id', 'target', 'pt', 'k', 'field', 'inputType', 'event', 'load']);

// field name -> { deny } for a typed question, { numeric } for a scale, { values } for a list of options.
export function fieldRules(plan) {
  const rules = new Map();
  const add = (id, rule) => {
    if (typeof id !== 'string') return;
    const cur = rules.get(id);
    if (!cur) return rules.set(id, rule);
    if (cur.deny || rule.deny) return rules.set(id, { deny: true });   // the same name typed anywhere: never kept
    rules.set(id, { numeric: cur.numeric || rule.numeric, values: new Set([...(cur.values || []), ...(rule.values || [])]) });
  };
  const walk = x => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (typeof x.id === 'string' && typeof x.type === 'string') {
      const values = Array.isArray(x.options) ? new Set(x.options.map(o => String(o && typeof o === 'object' ? o.value : o))) : null;
      if (x.type === 'text' || x.type === 'number') add(x.id, { deny: true });
      else if (['scale', 'slider', 'confidence'].includes(x.type)) add(x.id, { numeric: true });
      else if (x.type === 'matrix') (x.rows || []).forEach(r => add(r && r.id, { values: values || new Set() }));
      else if (values) add(x.id, { values });
    }
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v);
  };
  walk(plan);
  return rules;
}

function mayKeep(field, value, rules) {
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return !rules.get(field)?.deny;
  if (Array.isArray(value)) return value.length <= 60 && value.every(v => !Array.isArray(v) && mayKeep(field, v, rules));
  if (typeof value !== 'string') return false;
  const r = rules.get(field);
  if (r) return !r.deny && ((r.numeric && NUMERIC.test(value)) || !!r.values?.has(value));
  if (field === 'answer') return /^(\{"choice":\d{1,3}\}|\{"choices":\[\d{1,3}(,\d{1,3})*\]\})$/.test(value);   // a quiz question: the options picked, by position
  return MARKS.test(String(field)) && value.length <= 80;
}
function typedLength(value) {
  if (typeof value === 'string') {
    if (/^\{"(text|number)":/.test(value)) { try { const o = JSON.parse(value); return String(o.text ?? o.number).length; } catch { /* cut short: its own length */ } }
    return value.length;
  }
  return Math.min(jsonSize(value), 1e6);
}

export function redactEvents(events, rules) {
  let redacted = 0;
  const out = [];
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const o = {};
    for (const [k, v] of Object.entries(e)) {
      if (k === 'value') {
        if (e.type === 'answer' && mayKeep(e.field, v, rules)) o.value = v;
        else { o.len = typedLength(v); redacted++; }
      } else if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) o[k] = v;
      else if (typeof v === 'string' && TEXT_PROPS.has(k)) o[k] = v.slice(0, 200);
      else if (v !== undefined) redacted++;
    }
    out.push(o);
  }
  return { events: out, redacted };
}

// The raw event log is stored when it fits (20,000 events, about 3 MB). A longer log keeps every event except
// pointer moves, which are thinned to every second, fourth, ... sample until it fits. If it still does not fit, the end is
// cut off. Each of these is recorded with the trial (rawSummary).
const RAW_MAX_EVENTS = 20000, RAW_MAX_BYTES = 3e6;
export function fitRaw(events) {
  let ev = events.filter(e => e && typeof e === 'object'), thinned = 0, cut = 0;
  for (let pass = 0; pass < 6 && (ev.length > RAW_MAX_EVENTS || jsonSize(ev) > RAW_MAX_BYTES); pass++) {
    let n = 0;
    const next = ev.filter(e => e.type !== 'move' || n++ % 2 === 0);
    if (next.length === ev.length) break;
    thinned += ev.length - next.length; ev = next;
  }
  const full = ev.length;
  if (ev.length > RAW_MAX_EVENTS) ev = ev.slice(0, RAW_MAX_EVENTS);
  while (ev.length && jsonSize(ev) > RAW_MAX_BYTES) ev = ev.slice(0, Math.floor(ev.length * Math.min(0.95, RAW_MAX_BYTES / jsonSize(ev))));
  cut = full - ev.length;
  return { events: ev, thinned, cut };
}
export const keepRaw = events => fitRaw(events).events;

export const digest = events => createHash('sha256').update(JSON.stringify(events)).digest('hex');

// How complete the log was when it arrived. The browser numbers its events (n) without gaps from the item's start to its end,
// so a missing or repeated number shows an event lost or duplicated on the way. A client from before the numbering is
// unnumbered: nothing can be said about it, which is different from "nothing is missing".
export function sequenceOf(events) {
  const ns = events.map(e => e && e.n).filter(n => Number.isSafeInteger(n) && n >= 0);
  if (!ns.length) return null;
  const seen = new Set(ns);
  let lo = Infinity, hi = -Infinity, outOfOrder = 0;
  ns.forEach((n, i) => { if (n < lo) lo = n; if (n > hi) hi = n; if (i && n < ns[i - 1]) outOfOrder++; });
  const begin = events.find(e => e && e.type === 'item_begin'), end = events.findLast(e => e && e.type === 'item_end');
  return { first: lo, last: hi, missing: hi - lo + 1 - seen.size, repeated: ns.length - seen.size, outOfOrder, unnumbered: events.length - ns.length, begin: !!begin && begin.n === lo, end: !!end && end.n === hi };
}

// Clean, fit and describe one trial's raw log. summary goes into the trial record (data.raw), events into raw/.
export function prepareRaw(sent, plan) {
  if (!Array.isArray(sent) || !sent.length) return { events: [], summary: null };
  const clean = redactEvents(sent, fieldRules(plan)), fit = fitRaw(clean.events), seq = sequenceOf(sent);
  const summary = { sent: sent.length, kept: fit.events.length };
  if (fit.events.length) summary.sha256 = digest(fit.events);
  if (fit.thinned) summary.thinned = fit.thinned;
  if (fit.cut) summary.cut = fit.cut;
  if (clean.redacted) summary.redacted = clean.redacted;
  if (seq) summary.seq = seq;
  const b = clean.events.find(e => e.type === 'item_begin'), e = clean.events.findLast(x => x.type === 'item_end');
  const clock = x => x && x.wall > 1e12 && x.wall < 1e13;   // a real date, not junk
  if (clock(b)) {
    summary.startedAt = b.wall;   // the participant's own clock when the item began
    if (/^[a-z0-9]{1,40}$/i.test(b.load || '')) summary.load = b.load;   // which page load it came from
    // The computer's clock against the timer that measures the item: a large difference means sleep or a changed clock.
    if (clock(e)) summary.clockDiffMs = Math.round((e.wall - b.wall) - (e.t - b.t));
  }
  return { events: fit.events, summary };
}

// One word for the exports. '' when no raw log was sent (or the study's version did not say).
export function rawStatus(raw) {
  if (!raw) return '';
  if (raw.lost) return 'lost';
  if (raw.cut) return 'cut';
  if (!raw.seq || raw.seq.unnumbered) return 'unverified';
  if (raw.seq.missing || raw.seq.repeated || raw.seq.outOfOrder || !raw.seq.begin || !raw.seq.end) return 'gaps';
  return raw.thinned ? 'thinned' : 'complete';
}

// Is the stored raw log the one the trial record describes?
//   match       the digest agrees          mismatch  it does not (changed since, or two saves arrived at once)
//   unverified  stored before digests      missing   the trial says a log was stored and it is not there
//   lost        the log could not be stored when the trial was saved   orphan  a log with no trial record
//   none        no log was sent
export function checkRaw(rec, stored) {
  const raw = rec && rec.data && rec.data.raw, ev = stored && Array.isArray(stored.events) ? stored.events : null;
  if (!rec) return ev ? 'orphan' : 'none';
  if (!ev) return !raw || !raw.kept ? 'none' : raw.lost ? 'lost' : 'missing';
  if (!raw || !raw.sha256) return 'unverified';
  return digest(ev) === raw.sha256 ? 'match' : 'mismatch';
}
