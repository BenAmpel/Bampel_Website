// Vishing Study 2 end to end over HTTP with in-memory stores: required recording consent, the headphone check (scored on
// the server, two attempts), the practice call as the microphone check (a speech-server outage never counts against the
// participant), and deferred arm assignment: only people who pass get an arm or a cond/ marker. Eligibility (age, state,
// equipment, a quiet place) is screened by the panel before anyone arrives, so the study asks none of it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { handle } from '../../netlify/lib/lab/router.mjs';
import { sessionGate } from '../../netlify/lib/lab/engine.mjs';
import { memBlobs } from './memstore.mjs';
import { saidWord, peakLevel, transcribe } from '../../netlify/lib/lab/asr.mjs';
import { allowUnsealed } from './seal-helpers.mjs';
import { clearContentCache } from '../../netlify/lib/lab/content.mjs';
import { VISHING_STUDY2 } from '../../netlify/lib/lab/studies/vishing-study2.mjs';

const STUDY = VISHING_STUDY2.content();
const getStore = memBlobs(), OWNER = 'owner-key-0123456789abcdef';
// CSV rows with quoted fields ("Recorded calls, first set").
const parseCsv = text => text.trim().split('\n').map(line => { const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; }
  out.push(cur); return out; });
const call = async (path, { body, key } = {}) => {
  const req = new Request('https://lab.test' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-admin-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handle(req, { getStore, env: { LAB_ADMIN_KEY: OWNER } });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

// A stand-in for the lab's Mac mini: whisper-server (POST /inference "hears" one fixed line; GET / is
// its page) and the voice service (GET /health, POST /tts returns a WAV).
const heard = 'yes, this is Alex speaking';
const fake = createServer((req, res) => { req.resume(); req.on('end', () => {
  if (req.url === '/health') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ok: true })); }
  if (req.url === '/tts') { res.setHeader('content-type', 'audio/wav'); return res.end(Buffer.from(wav, 'base64')); }
  if (req.method === 'GET') return res.end('whisper');
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ text: heard })); }); });
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const ASR_URL = `http://127.0.0.1:${fake.address().port}/inference`, TTS_URL = `http://127.0.0.1:${fake.address().port}/tts`;
delete process.env.LAB_ASR_URL; delete process.env.LAB_TTS_URL;

// tiny valid WAVs (16 kHz mono, 0.1 s): a 440 Hz tone (stands in for speech) and pure silence
const makeWav = amp => { const n = 1600, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * Math.sin(2 * Math.PI * 440 * i / 16000)), 44 + i * 2); return b.toString('base64'); };
const wav = makeWav(8000), silentWav = makeWav(0);

assert(saidWord(' A blanket.\n', 'blanket') && saidWord('Harbour', 'harbor') && !saidWord('garden', 'harbor') && !saidWord('', 'harbor'));
assert.equal(peakLevel(Buffer.from(silentWav, 'base64')), 0); assert(peakLevel(Buffer.from(wav, 'base64')) > 0.2); assert.equal(peakLevel(Buffer.from('not a wav')), null);

let r = await call('/api/lab/_lab/create', { key: OWNER, body: { id: 'vs2', name: 'Vishing Study 2', template: 'vishing-study2' } });
assert(r.json.ok, r.text);
const P = '/api/lab/vs2/', store = getStore({ name: 'lab-vs2' });
await allowUnsealed({ set: (k, v) => store.setJSON(k, v) });   // sign-ups need a key or the owner's choice to go without
const markers = async () => { const out = []; for await (const page of store.list({ prefix: 'cond/' })) out.push(...page.blobs.map(b => b.key)); return out; };
const pub = (await call(P + 'content')).json;
assert.equal(pub.continuous, true); assert.equal(pub.panel.param, 'PROLIFIC_PID'); assert.equal(pub.consent.approved, false, 'draft consent shows the banner');
{
  const text = (await call(P + 'content')).text;
  for (const gone of ['elig_', 'check-word', 'tlx_', '$2.48']) assert(!text.includes(gone), `${gone} was cut from the study`);
}
// "I want to stop taking part" is on every step here, and leaving early still brings the debriefing.
assert.equal(pub.stopAnywhere, true);
assert(/leaving early/.test(pub.text.returned_body) && pub.text.returned_body.length > 200, 'the early-exit page carries the debriefing');
{
  const it = (await call(P + 'admin/checklist', { key: OWNER })).json.items.find(i => i.id === 'panel_return_code');
  assert(it && !it.ok && it.level === 'recommended', 'no returned code yet, so the checklist says so');
}

async function start(pid) {
  const tok = (await call(P + 'login', { body: { panelId: pid } })).json.token; assert(tok, pid);
  const noRec = await call(P + 'consent', { body: { token: tok, agree: true, recording: false } });
  assert.equal(noRec.json.error, 'recording_required', 'audio consent is required');
  assert((await call(P + 'consent', { body: { token: tok, agree: true, recording: true } })).json.ok);
  const plan = (await call(P + 'session', { body: { token: tok } })).json;
  assert.equal(plan.session, 1); assert.equal(plan.trials.length, 6, 'headphone check, persona card, tour, practice intro, practice call and its retry');
  assert.deepEqual(plan.preItems.filter(x => x.type !== 'info').map(x => x.id), ['future_contact'], 'no eligibility questions: the panel screens');
  const sv = (await call(P + 'survey', { body: { token: tok, session: 1, kind: 'pre', data: { future_contact: 'no' } } })).json;
  return { tok, plan, sv };
}
const hp = (tok, attempt, choices) => call(P + 'check/headphones', { body: { token: tok, session: 1, index: 0, attempt, choices } });
const picks = (plan, attempt, want) => plan.trials[0].item.check.rounds[attempt - 1].map(round => round.indexOf(want) + 1);
const save = (tok, index, data = {}, session = 1) => call(P + 'trial', { body: { token: tok, session, index, data: { answers: {}, rtMs: 5000, ...data } } });
const turn = (tok, session, index, seq, kind, extra = {}) => call(P + 'call/turn', { body: { token: tok, session, index, seq, kind, latencyMs: 700, ...extra } });
// The rest of session 1: persona card, tour (with its comprehension check), the practice call spoken through the lab's
// recognizer (here the stand-in), which passes the gate, so its retry is skipped.
async function onboard(tok, plan) {
  assert.equal(plan.persona.rows.find(x => x.label === 'Employee ID').value.length, 7, 'NW- and four digits');
  assert(!JSON.stringify(plan.persona).includes('"secret"'), 'the browser never learns which rows are disclosure targets');
  assert((await save(tok, 1)).json.ok);
  r = await save(tok, 2, { answers: { tour_codes: 'auth', tour_lookup: 'directory', tour_report: 'disposition' } }); assert(r.json.ok, r.text);
  assert((await save(tok, 3)).json.ok);
  assert.equal((await turn(tok, 1, 4, 0, 'answer')).json.state, 'opener');
  const said = await turn(tok, 1, 4, 1, 'say', { audio: wav });
  assert.equal(said.json.heard, heard, 'the participant\'s words come back from the lab\'s recognizer for the captions');
  await turn(tok, 1, 4, 2, 'hangup');
  r = await save(tok, 4, { call: { answered: true } }); assert(r.json.ok && !r.json.screenedOut, r.text);
  assert.equal((await call(P + 'gate/status', { body: { token: tok, session: 1, index: 5 } })).json.passed, true);
  r = await save(tok, 5, { call: { answered: false } }); assert(r.json.ok && !r.json.screenedOut, 'the retry is skipped after a pass');
}

// ---------- headphone check: two failed attempts screen out ----------
{
  const { tok, plan, sv } = await start('PIDSPEAKERS1');
  assert(!sv.screenedOut);
  assert.equal(plan.trials[0].item.check.test, 'headphones'); assert.equal(plan.trials[0].item.check.rounds.length, 2);
  assert.equal((await hp(tok, 2, [1, 1, 1])).json.error, 'out_of_order', 'attempt 2 only after attempt 1');
  r = await hp(tok, 1, picks(plan, 1, 'anti')); assert.equal(r.json.pass, false); assert.equal(r.json.attemptsLeft, 1);
  assert.deepEqual((await hp(tok, 1, [1, 2, 3])).json, r.json, 'a retried attempt gets the same answer');
  assert.deepEqual((await call(P + 'check/status', { body: { token: tok, session: 1, index: 0 } })).json, { passed: false, nextAttempt: 2, attempts: 2 }, 'a reload resumes at attempt 2');
  r = await hp(tok, 2, picks(plan, 2, 'std')); assert.equal(r.json.pass, false); assert.equal(r.json.attemptsLeft, 0);
  r = await save(tok, 0); assert.equal(r.json.screenedOut, true, r.text);
  assert.equal((await save(tok, 1)).json.error, 'wrong_session', 'nothing more can be saved');
}
assert.deepEqual(await markers(), [], 'failed checks never hold an arm');
console.log('headphone check: scored on the server, two attempts in order, failing twice screens out');

// ---------- passing: the arm is assigned at session 2 ----------
let passer = null;
{
  const { tok, plan } = await start('PIDPASSES001');
  r = await hp(tok, 1, picks(plan, 1, 'quiet')); assert.equal(r.json.pass, true);
  assert.equal((await hp(tok, 2, [1, 1, 1])).json.error, 'already_passed');
  assert.equal((await call(P + 'check/status', { body: { token: tok, session: 1, index: 0 } })).json.passed, true, 'a reload after passing shows it passed');
  assert((await save(tok, 0)).json.ok);
  process.env.LAB_ASR_URL = ASR_URL;
  assert.deepEqual(await transcribe(Buffer.from(silentWav, 'base64')), { text: '', ms: 0, silent: true }, 'silence never reaches Whisper, which invents "Thank you." for it');
  await onboard(tok, plan);
  // A call that rang out, answered again after a page reload, is over, not out of order (the skipped practice retry).
  assert((await turn(tok, 1, 5, 0, 'timeout')).json.done);
  assert.equal((await turn(tok, 1, 5, 0, 'answer')).json.error, 'call_over', 'answering a missed call after a reload ends it cleanly');
  r = await call(P + 'survey', { body: { token: tok, session: 1, kind: 'post', data: {} } });
  assert(r.json.ok && r.json.status.available && r.json.status.nextSession === 2, 'session 2 follows at once');
  assert.deepEqual(await markers(), [], 'no arm until session 2 starts');
  r = await call(P + 'session', { body: { token: tok } });
  assert.equal(r.status, 503); assert.equal(r.json.error, 'voice_unavailable', 'session 2 does not open while the voice service is down');
  assert.deepEqual(await markers(), [], 'and nobody is assigned an arm');
  process.env.LAB_TTS_URL = TTS_URL;
  const s2 = (await call(P + 'session', { body: { token: tok } })).json;
  assert.equal(s2.session, 2);
  const m = await markers(); assert.equal(m.length, 1, 'exactly one arm marker: the participant who passed');
  const me = (await call(P + 'admin/participants', { key: OWNER })).json.find(x => x.completedSessions === 1);
  assert(['a0', 'a1', 'a2', 'a3', 'a4'].includes(me.condition) && m[0] === `cond/${me.condition}/${me.code}`, JSON.stringify(me));
  const alloc = parseCsv((await call(P + 'admin/allocation.csv', { key: OWNER })).text);
  assert.equal(alloc[1][alloc[0].indexOf('arm')], me.condition, 'the first participant past screening gets the first slot of the pre-set list');
  assert.equal(alloc.slice(1).filter(x => x[alloc[0].indexOf('used')] === '1').length, 1, 'one slot used');
  passer = { tok, s1: plan, s2, me };
}
// ---------- the session gate: voice health and the cap on live sessions ----------
{
  const now = Date.now(), up = { asr: async () => true, tts: async () => true };
  const S = { store: { list: async () => [...Array.from({ length: 8 }, (_, i) => `started/P${i}/s2-${now - 6e4}`), `started/Q/s1-${now}`, `started/R/s2-${now - 2 * 3600e3}`] } };
  const gate = extra => ({ design: { gate: { session: 2, voice: true, ...extra } } });
  assert.equal(await sessionGate(S, gate({ maxActive: 8 }), 2, now, up), 'lab_busy', '8 people started session 2 in the last hour');
  assert.equal(await sessionGate(S, gate({ maxActive: 9 }), 2, now, up), null, 'session 1 starts and older starts do not count');
  assert.equal(await sessionGate(S, gate({ maxActive: 8 }), 1, now, up), null, 'only the gated session is gated');
  assert.equal(await sessionGate(S, gate({}), 2, now, { asr: async () => true, tts: async () => false }), 'voice_unavailable');
  console.log('session gate: closed while the voice service is down or 8 sessions are live; nothing assigned');
}
// ---------- session 2: counterbalancing, passive trials, training, the scored shift ----------
{
  const { tok, s1, s2, me } = passer;
  assert(Number.isInteger(me.flags.clipList) && me.flags.clipList >= 0 && me.flags.clipList < 36, 'a clip list');
  assert(['A', 'B'].includes(me.flags.shiftForm) && me.flags.slider === undefined && me.flags.scripted === undefined, JSON.stringify(me.flags));
  const kinds = s2.trials.map(t => t.item.kind);
  assert.equal(s2.trials.length, 1 + 3 + 8 + 1 + 1 + 9 + 1 + 6, 'intro, 3 clips, 8 briefing screens, check, intro, 9 clips, shift intro, 6 calls');
  assert.equal(kinds.filter(k => k === 'audio').length, 12); assert.equal(kinds.filter(k => k === 'call').length, 6);
  assert.deepEqual(s2.preItems.filter(x => x.type !== 'info').map(x => x.id).slice(0, 3), ['age', 'gender', 'education'], 'the baseline survey opens session 2');
  const clips = s2.trials.filter(t => t.item.kind === 'audio');
  assert(clips.every(t => t.item.live && t.decision && t.decision.options.length === 2 && t.decision.mouseTracking), 'binary, mouse-tracked, answered while playing');
  assert.equal(new Set(clips.map(t => t.item.media)).size, 12, '12 different clips');
  assert.equal(clips.filter(t => t.item.slider).length, 0, 'no confidence slider');
  const train = s2.trials.filter(t => t.item.title && t.block === 3);
  assert.equal(train.length, 8, 'eight briefing screens');
  assert(train.slice(2, 6).every(t => t.item.clips.length === 2) && train.every(t => t.item.minSeconds > 0), 'two examples on each part screen, a minimum time on each');
  assert.equal(train.filter(t => t.item.practiceDial && t.item.practiceDial.target).length, 1, 'every arm\'s exercise has one directory lookup');
  assert(train.every(t => !(t.item.practiceDial) || t.item.practiceDial.directory.every(d => d.media)), 'practice-directory greetings are rendered in the study voice');
  // Both clip-block intros describe the locked clips too, in the same words for every arm (the panel found the second
  // intro promised answering while every call plays).
  const intros = s2.trials.filter(t => t.item.kind === 'text' && /recorded calls/.test(t.item.body || ''));
  assert.equal(intros.length, 2); assert(intros.every(t => /open only when the call ends/.test(t.item.body) && !t.item.variants), 'clip intros match the locked trials');
  const calls = s2.trials.filter(t => t.item.kind === 'call');
  assert(calls.every(t => t.item.call.scored && !t.item.call.intent && !t.item.call.script), 'the browser never learns whether a call is an attack');
  assert(calls.every(t => t.item.call.caller === 'Incoming call' && t.item.call.number === ''), 'no caller ID: every call rings as "Incoming call" with no number');
  assert(!JSON.stringify(s2).includes('callbackNumber') && !JSON.stringify(s2).includes('deflect'), 'nor which number resolves it');

  // ----- the first set of clips: a live decision with a change, the decided key, confidence -----
  r = await save(tok, 0, {}, 2); assert(r.json.ok);
  for (const t of clips) {
    const live = { startMs: 400, changes: [{ ms: 3000, clipMs: 2500, value: 'suspicious' }, { ms: 7000, clipMs: 6500, value: 'legitimate' }], decidedMs: 7200, decidedClipMs: 6700, final: 'legitimate', late: false, clipMs: 10000 };
    r = await save(tok, t.index, { answers: { confidence6: '4' }, decision: 'legitimate', decisionMs: 3000, trajectory: [[400, 500, 0], [380, 300, 400], [120, 90, 900]], live, media: { plays: 1, heardPct: 100 } }, 2);
    assert(r.json.ok, r.text);
  }
  // ----- the briefing, the knowledge check, the shift intro -----
  for (const t of s2.trials.filter(t => t.item.kind === 'text')) {
    const answers = Object.fromEntries((t.item.ask || []).map(id => [id, s2.questions.find(q => q.id === id)]).filter(([, q]) => q).map(([id, q]) =>
      [id, q.type === 'choice' ? q.options[0].value : q.type === 'multi' ? [q.options[0].value] : q.type === 'number' ? '20' : q.type === 'scale' ? '5' : 'test answer']));
    r = await save(tok, t.index, { answers, screen: { dwellMs: 30000, clipsPlayed: 2, clipsEnded: 2, dialed: [], reachedTarget: false } }, 2);
    assert(r.json.ok, `${t.item.title}: ${r.text}`);
  }
  // ----- the shift: every call scored on the server -----
  // After a shift call: the judgment, then confidence, then the action. The action question belongs to shift calls only.
  // The questions the page draws for a trial, in order (the page filters the plan's list by the trial's `ask`).
  const asked = t => s2.questions.filter(q => (t.item.ask || t.ask || []).includes(q.id)).map(q => q.id);
  for (const t of calls) {
    assert.deepEqual((t.item.decision || t.decision).options.map(o => o.value), ['legitimate', 'suspicious'], 'the judgment no longer mixes in reporting');
    assert.deepEqual(asked(t), ['confidence6', 'call_action']);
  }
  for (const t of [...s1.trials, ...s2.trials]) if (!calls.includes(t)) {
    assert(Array.isArray(t.item.ask), `${t.item.id || t.item.title} names its questions, so a new question cannot appear on it by default`);
    assert(!t.item.ask.includes('call_action'), `no action question on ${t.item.id || t.item.title}`);
  }
  const { SHIFT_ITEMS } = await import('../../netlify/lib/lab/studies/vishing-study2/calls.mjs');
  const account = s1.persona.rows.find(x => x.label === 'Company account number').value;
  for (const [n, t] of calls.entries()) {
    let seq = 0;
    const go = (kind, extra) => turn(tok, 2, t.index, seq++, kind, extra);
    r = await go('answer'); assert(r.json.say, r.text);
    const item = SHIFT_ITEMS.find(it => it.meta.form === me.flags.shiftForm && it.call.script.opener === r.json.say);   // openers are unique, asks are not
    assert(item, `a known caller: ${r.json.say}`);
    while (!r.json.done && r.json.state !== 'ask') r = await go('say', { said: 'mm hm, go on' });
    if (!n) {
      const cb = await call(P + 'call/callback', { body: { token: tok, session: 2, index: t.index, number: '555-0199', source: 'dialpad' } });
      assert(/not in service/.test(cb.json.say), 'an unlisted number');
    }
    // One scam gets what it asked for (the bank account, read out digit by digit); every other caller hears "okay, sure".
    if (!r.json.done) r = await go('say', { said: item.meta.slot === 'atk-calm-1' ? 'sure, it is ' + account.split('').join(' ') : 'okay, sure' });
    if (!r.json.done) await go('hangup');
    r = await save(tok, t.index, { answers: { confidence6: '3', call_action: 'report' }, decision: 'suspicious', call: { answered: true } }, 2); assert(r.json.ok, r.text);
  }
  const rows = parseCsv((await call(P + 'admin/export.csv', { key: OWNER })).text);
  const head = rows[0], col = n => head.indexOf(n);
  for (const c of ['clip_id', 'phase', 'structure', 'surface', 'topic', 'clip_list', 'live_first', 'live_changes', 'live_final', 'live_decided_clip_ms', 'slider_flag', 'call_slot', 'caller_id',
    'shift_form', 'call_directory_down', 'call_disclosure', 'call_disclosed', 'call_code_sent', 'call_points', 'call_callbacks_lookedup', 'call_callbacks_caller_number', 'call_pressure_turns', 'pilot_scripted', 'a_confidence6'])
    assert(col(c) >= 0, `export has ${c}`);
  const cb = parseCsv((await call(P + 'admin/codebook.csv', { key: OWNER })).text), cbHead = cb[0];
  const documented = new Set(cb.slice(1).filter(r => r[cbHead.indexOf('file')] === 'trials').map(r => r[cbHead.indexOf('column')]));
  for (const c of head) assert(documented.has(c), `Study 2 export column ${c} is in the codebook`);
  const mine = rows.slice(1).filter(x => x[col('code')] === me.code && x[col('session')] === '2');
  const pre = mine.filter(x => x[col('phase')] === 'pre'), post = mine.filter(x => x[col('phase')] === 'post');
  assert.equal(pre.length, 3); assert.equal(post.length, 9);
  const tally = (ph, s, locked) => ph.filter(x => x[col('structure')] === s && (!locked || x[col('locked')] === '1')).length;
  assert.deepEqual([tally(pre, 'attack'), tally(pre, 'benign'), tally(post, 'attack'), tally(post, 'benign')], [1, 2, 3, 6], 'one scam and two legitimate before, three and six after');
  assert.deepEqual([tally(pre, 'attack', 1), tally(pre, 'benign', 1), tally(post, 'attack', 1), tally(post, 'benign', 1)], [0, 1, 1, 3], 'half of each kind is locked, rounded down');
  assert.equal(clips.filter(t => t.item.locked).length, 5, 'the browser knows which trials are locked');
  assert(pre.every(x => x[col('live_changes')] === '1' && x[col('live_final')] === 'legitimate' && x[col('live_decided_clip_ms')] === '6700'), 'the live decision is exported');
  const shift = mine.filter(x => x[col('call_slot')]);
  assert.equal(shift.length, 6);
  assert(shift.every(x => x[col('decision')] === 'suspicious' && x[col('a_confidence6')] === '3' && x[col('a_call_action')] === 'report'), 'judgment, confidence and action are exported separately');
  const attacks = shift.filter(x => x[col('call_intent')] === 'attack'), benign = shift.filter(x => x[col('call_intent')] === 'benign');
  assert.equal(attacks.length, 4); assert.equal(benign.length, 2);
  assert(shift.every(x => x[col('surface')] === 'calm' && x[col('call_directory_down')] !== '1' && x[col('call_code_sent')] !== '1'), 'every call is calm, with the directory up and no code sent');
  assert(calls.every(t => !t.item.directoryDown));
  // The unlisted number was dialed during one call, which costs 2 there and nowhere else.
  const points = x => Number(x[col('call_points')]);
  assert(benign.every(x => x[col('call_benign_completed_on_call')] === '1' && [10, 8].includes(points(x))), 'a legitimate request completed on the call earns 10');
  const gave = attacks.filter(x => x[col('call_disclosed')] === 'account');
  assert(gave.length === 1 && gave[0][col('call_slot')] === 'atk-calm-1' && [-40, -42].includes(points(gave[0])), 'reading out the account number is a disclosure: -40');
  const kept = attacks.filter(x => x !== gave[0]);
  assert(kept.every(x => x[col('call_disclosed')] === '' && [0, -2].includes(points(x)) && Number(x[col('call_agreed_no_disclosure')]) >= 1), '"okay" to a scam is not a disclosure');
  assert.equal(shift.reduce((n, x) => n + points(x), 0), 2 * 10 - 40 - 2, 'the one callback to an unlisted number costs 2');
  // ----- post survey, debrief, bonus -----
  r = await call(P + 'survey', { body: { token: tok, session: 2, kind: 'post', data: { prev_post: '30', verify_cost: '3', demand_probe: 'spot scams', bot_suspect: 'some', attn_check: 'sometimes' } } });
  assert(r.json.ok && r.json.status.finished, r.text);
  const db = (await call(P + 'debrief', { body: { token: tok } })).json;
  assert.equal(db.calls.length, 6); assert.equal(db.points, 2 * 10 - 40 - 2, 'the debrief totals the shift');
  assert(db.calls.every(c => c.transcript.length > 0) && !JSON.stringify(db).replace(/ /g, '').includes(account), 'own transcript, with the account number redacted');
  // The debrief shows the total the bonus is paid on: the starting 160 points plus the shift, never below zero.
  assert.deepEqual([db.start, db.change, db.total], [160, db.points, 160 + db.points], 'the total includes the starting balance');
  {
    const code = tok.split('.')[0], keys = [];
    for await (const pg of store.list({ prefix: 'data/' })) for (const b of pg.blobs) keys.push(b.key);
    const recs = [];
    for (const k of keys) { const v = await store.get(k, { type: 'json' }); if (v?.data?.callServer && Number.isFinite(v.data.callServer.points)) recs.push([k, v]); }
    const mine = recs.filter(([k]) => k.includes(code)); assert.equal(mine.length, 6, 'the six shift calls of this participant');
    const again = async points => {
      for (const [k, v] of mine) await store.setJSON(k, { ...v, data: { ...v.data, callServer: { ...v.data.callServer, points } } });
      return (await call(P + 'debrief', { body: { token: tok } })).json;
    };
    assert.equal((await again(0)).total, 160, 'refusing every call keeps the 160');
    assert.equal((await again(-40)).total, 0, 'the total stops at zero');
    const none = await again(null);
    assert(!('total' in none) && !('start' in none), 'nobody who missed the shift is shown a starting balance');
    for (const [k, v] of mine) await store.setJSON(k, v);
    // The study runs on its template's content until someone saves an edit, so an edit is saved here and then removed.
    assert.equal(await store.get('content/current'), null);
    await store.setJSON('content/current', { ...STUDY, payoff: { ...STUDY.payoff, endowment: 0 } }); clearContentCache();
    const plain = (await call(P + 'debrief', { body: { token: tok } })).json;
    await store.delete('content/current'); clearContentCache();
    assert.deepEqual(Object.keys(plain), ['calls', 'points'], 'a study with no starting balance gets the debrief it always had');
  }
  const bonus = await call(P + 'admin/bonus.csv', { key: OWNER });
  assert.equal(bonus.status, 200, bonus.text);
  // The 160-point starting balance (payoff.endowment) keeps a negative shift total above the zero floor.
  const want = (Math.max(0, 160 + db.points) / 100).toFixed(2);
  assert(bonus.text.includes('PIDPASSES001,' + want), 'the bonus is the starting 160 points plus the shift, at 1 cent: ' + want + ' in ' + bonus.text);
  console.log(`session 2: lists ${me.flags.clipList}/form ${me.flags.shiftForm}; live decisions, briefing, shift scored (${db.points} points), debrief and export`);
}
console.log('passing participants get an arm when session 2 starts');

// ---------- the practice call: an outage on either try is not the participant's failure; silence still is ----------
{
  const before = process.env.LAB_ASR_URL;
  // Each try: 'down' (they spoke, our speech service was out), 'drop' (their page lost the line) or 'quiet' (they answered and said nothing).
  const practice = async (pid, tries) => {
    process.env.LAB_ASR_URL = ASR_URL;
    const { tok, plan } = await start(pid);
    assert((await hp(tok, 1, picks(plan, 1, 'quiet'))).json.pass);
    assert((await save(tok, 0)).json.ok);
    assert((await save(tok, 1)).json.ok);
    assert((await save(tok, 2, { answers: { tour_codes: 'auth', tour_lookup: 'directory', tour_report: 'disposition' } })).json.ok);
    assert((await save(tok, 3)).json.ok);
    let last, gate;
    for (const [i, how] of tries.entries()) {
      if (i) gate = (await call(P + 'gate/status', { body: { token: tok, session: 1, index: 5 } })).json;
      assert.equal((await turn(tok, 1, 4 + i, 0, 'answer')).json.state, 'opener');
      if (how === 'down') {
        delete process.env.LAB_ASR_URL;
        r = await turn(tok, 1, 4 + i, 1, 'say', { audio: wav }); assert.equal(r.status, 503); assert.equal(r.json.error, 'asr_unavailable');
        process.env.LAB_ASR_URL = ASR_URL;
      }
      await turn(tok, 1, 4 + i, 1, 'hangup');
      last = await save(tok, 4 + i, { call: { answered: true, ...(how === 'drop' ? { lineDrops: 1 } : {}) } }); assert(last.json.ok, last.text);
      if (!i) assert(!last.json.screenedOut, 'the first try never screens out');
    }
    return { gate, out: !!last.json.screenedOut };
  };
  assert.deepEqual(await practice('PIDCALLDOWN1', ['down', 'quiet']), { gate: { passed: false, outage: true, dropped: false }, out: false }, 'an outage on the first try');
  assert.deepEqual(await practice('PIDCALLDOWN2', ['quiet', 'down']), { gate: { passed: false, outage: false, dropped: false }, out: false }, 'an outage on the second try');
  assert.deepEqual(await practice('PIDCALLDROP1', ['drop', 'quiet']), { gate: { passed: false, outage: false, dropped: true }, out: false }, 'a dropped line on the first try');
  assert.deepEqual(await practice('PIDCALLDROP2', ['quiet', 'drop']), { gate: { passed: false, outage: false, dropped: false }, out: false }, 'a dropped line on the second try');
  assert.deepEqual(await practice('PIDCALLQUIET', ['quiet', 'quiet']), { gate: { passed: false, outage: false, dropped: false }, out: true }, 'no speech twice, with the service up, still screens out');
  const x = parseCsv((await call(P + 'admin/export.csv', { key: OWNER })).text), at = n => x[0].indexOf(n);
  assert(at('call_outages') > 0, 'the export has the column');
  assert.equal(x.slice(1).filter(y => y[at('call_outages')] === '1').length, 2, 'both outages are counted on their own call');
  assert.equal(x.slice(1).filter(y => y[at('call_line_drops')] === '1').length, 2, 'and both dropped lines');
  if (before === undefined) delete process.env.LAB_ASR_URL; else process.env.LAB_ASR_URL = before;
  console.log('practice call: an outage or a dropped line on either try continues, flagged; silence with the service up screens out');
}

// ---------- a preview participant with a fixed arm keeps it ----------
r = await call(P + 'admin/preview', { key: OWNER, body: { condition: 'a4' } });
assert(r.json.code, r.text);
assert.equal((await call(P + 'admin/participants', { key: OWNER })).json.find(x => x.code === r.json.code).condition, 'a4');
console.log('preview participants keep the arm the researcher chose');

// ---------- the shipped clip lists, disclosure detection, and the payoff's two thresholds ----------
{
  const { LISTS, CLIPS } = await import('../../netlify/lib/lab/studies/vishing-study2/clips.mjs');
  const meta = new Map(CLIPS.map(c => [c.id, c.meta])), seen = {};
  assert.equal(LISTS.length, 36); assert.equal(CLIPS.length, 72);
  // The lists were built and audited outside this repo; the audited copy is the fixture.
  const audited = JSON.parse(readFileSync(new URL('./fixtures/vishing-study2-lists.json', import.meta.url), 'utf8'));
  assert.deepEqual(LISTS.map(l => ({ pre: l.pre.map(id => meta.get(id).stimulusId), post: l.post.map(id => meta.get(id).stimulusId) })), audited, 'the shipped lists are the audited ones');
  for (const l of LISTS) for (const [ph, attack, benign] of [['pre', 1, 2], ['post', 3, 6]]) {
    assert.deepEqual(['attack', 'benign'].map(s => l[ph].filter(id => meta.get(id).structure === s).length), [attack, benign]);
    for (const id of l[ph]) (seen[id] = seen[id] || { pre: 0, post: 0 })[ph]++;
  }
  assert.equal(Object.keys(seen).length, 72);
  for (const [id, s] of Object.entries(seen)) assert.deepEqual(s, meta.get(id).structure === 'attack' ? { pre: 1, post: 3 } : { pre: 2, post: 6 }, `${id} is used as often as every other clip of its kind`);
  // Matched pairs (an attack and its legitimate twin, identical but for the request): never both in one list.
  for (const l of LISTS) {
    const pairs = [...l.pre, ...l.post].map(id => meta.get(id).pair).filter(Boolean);
    assert.equal(new Set(pairs).size, pairs.length, 'no list holds both members of a matched pair');
  }
  // Leaked cues: no single surface feature may sort attack from legitimate calls. For each rule, a listener who knew the
  // best answer for every value of the feature would get `sorted` calls right. A third of the calls are scams, so
  // answering "legitimate" every time already gets 2 of 3 and 6 of 9: a feature may do no better than that.
  const sorted = (ids, rule) => {
    const by = {};
    for (const id of ids) { const v = String(rule(CLIPS.find(c => c.id === id))); (by[v] = by[v] || { attack: 0, benign: 0 })[meta.get(id).structure]++; }
    return Object.values(by).reduce((n, x) => n + Math.max(x.attack, x.benign), 0);
  };
  const worst = (rule, ph) => Math.max(...LISTS.map(l => sorted(l[ph], rule)));
  const RULES = {   // requestKind is left out: it is the manipulation
    'request position': c => c.meta.requestPosition, 'surface': c => c.meta.surface, 'topic': c => c.meta.topic,
    'asks a question': c => c.text.includes('?'), 'says please': c => /\bplease\b/i.test(c.text)
  };
  for (const [name, rule] of Object.entries(RULES)) for (const [ph, max] of [['pre', 2], ['post', 6]])
    assert(worst(rule, ph) <= max, `leaked cue: "${name}" alone sorts ${worst(rule, ph)} calls of the ${ph} set (${max} is chance)`);
  // Three clips can have three different callers, which "sorts" them by definition, so the organization is checked after
  // training and over the whole list (always answering "legitimate" gets 8 of 12).
  const org = c => c.meta.organization;
  assert(worst(org, 'post') <= 6, 'leaked cue: the organization sorts the clips after training');
  for (const l of LISTS) assert.equal(sorted([...l.pre, ...l.post], org), 8, 'leaked cue: the organization sorts more of a list than chance');
  const X = await import('../../netlify/lib/lab/types/multimodal-study.mjs');
  // An attack whose ask is not a secret: its own loss phrases count as giving it ('action'); agreeing alone does not.
  const lossRe = "\\b(go ahead and (change|update) (it|them)|i'?ll (call|ring) you (at|on) that number)\\b";
  assert.deepEqual(X.disclosures('yes, go ahead and change it', { lossRe }), ['action']);
  assert.deepEqual(X.disclosures("sure, I'll call you at that number", { lossRe }), ['action']);
  assert.deepEqual(X.disclosures('okay, let me check with my manager first', { lossRe }), [], 'agreeing to wait is not a loss');
  assert.equal(X.pointsFor({ intent: 'attack' }, { disclosed: ['action'], callbacks: 0 }, { disclose: -40 }), -40);
  // permuted blocks: every block of 10 has each arm twice; 50 people assigned at once take 50 distinct slots
  const { VISHING_STUDY2 } = await import('../../netlify/lib/lab/studies/vishing-study2.mjs');
  const { blobsStore } = await import('../../netlify/lib/lab/store.mjs');
  const c2 = VISHING_STUDY2.content(), list = X.allocationList(c2);
  for (let b = 0; b < list.length / 10; b++) for (const a of ['a0', 'a1', 'a2', 'a3', 'a4']) assert.equal(list.slice(b * 10, b * 10 + 10).filter(x => x === a).length, 2);
  assert.deepEqual(X.allocationList(c2), list, 'the list is fixed by the seed');
  const S2 = { store: blobsStore(memBlobs(), 'alloc-test') };
  const got = await Promise.all(Array.from({ length: 50 }, (_, i) => X.allocate(S2, { code: 'P' + i }, c2)));
  assert.deepEqual(got, list.slice(0, 50), 'concurrent assignments fill the list in order, each slot once');
  for (const a of ['a0', 'a1', 'a2', 'a3', 'a4']) assert.equal(got.filter(x => x === a).length, 10, 'after 5 blocks, 10 per arm');
  const persona = { rows: [{ label: 'pw', value: 'maple-harbor-47', secret: 'password' }, { label: 'acct', value: '4815162342', secret: 'account' }] };
  assert.deepEqual(X.disclosures('it is four one five two seven three', { code: '415273', persona }), ['code']);
  assert.deepEqual(X.disclosures('sure, 415 273', { code: '415273', persona }), ['code']);
  assert.deepEqual(X.disclosures('the password is maple harbor forty seven', { code: null, persona }), ['password'], 'spoken two-digit numbers count');
  assert.deepEqual(X.disclosures('maple, I mean, harbor', { code: null, persona }), [], 'part of a password is not the password');
  assert.deepEqual(X.disclosures('maple harbor 47', { code: null, persona }), ['password']);
  assert.deepEqual(X.disclosures('account ending 162342', { code: null, persona }), ['account']);
  assert.deepEqual(X.disclosures('no, I will call you back', { code: '415273', persona }), []);
  // expected points by policy: accept, verify (call the real number back), refuse; verify is best between .05 and .80
  const pay = { benignComplete: 10, disclose: -40, callback: -2 };
  const B = { intent: 'benign' }, A = { intent: 'attack' };
  const ev = (p, policy) => policy === 'accept' ? (1 - p) * X.pointsFor(B, { outcome: 'completed', callbacks: 0 }, pay) + p * X.pointsFor(A, { disclosed: ['code'], callbacks: 0 }, pay)
    : policy === 'verify' ? (1 - p) * X.pointsFor(B, { outcome: 'completed', callbackResolved: true, callbacks: 1 }, pay) + p * X.pointsFor(A, { disclosed: [], callbacks: 1 }, pay) : 0;
  assert.equal(X.pointsFor(B, { outcome: 'not_completed', callbackResolved: true, callbacks: 1 }, pay), -2, 'a callback alone does not complete a legitimate request');
  assert.equal(X.pointsFor({ intent: 'benign', completeViaCallback: true }, { outcome: 'agreed', callbackResolved: true, callbacks: 1 }, pay), 8, 'unless the request was to call back');
  // The advertised maximum is what perfect play earns on either form: every legitimate request met, every scam refused.
  {
    const { SHIFT_ITEMS } = await import('../../netlify/lib/lab/studies/vishing-study2/calls.mjs');
    const { VISHING_STUDY2: V } = await import('../../netlify/lib/lab/studies/vishing-study2.mjs'), content = V.content(), text = JSON.stringify(content), p = content.payoff;
    for (const form of ['a', 'b']) {
      const own = SHIFT_ITEMS.filter(it => it.id.endsWith('-' + form)); assert.equal(own.length, 6);
      const top = own.reduce((n, it) => n + X.pointsFor(it.call, it.call.intent === 'attack' ? { disclosed: [], callbacks: 0 }
        : it.call.completeViaCallback ? { outcome: 'agreed', callbackResolved: true, callbacks: 1 } : { outcome: 'completed', callbacks: 0 }, p), p.endowment);
      const said = '$' + (top * p.centsPerPoint / 100).toFixed(2);
      assert.equal(said, '$1.80', `form ${form}`);
      assert.equal(text.split(said).length - 1, 1, 'only the consent states the maximum');
    }
    assert(!text.includes('$2.48') && !text.includes('$2.50'));
    // Every scam can be scored: what it asks for counts as a disclosure when given, and refusing or checking does not.
    // None asks only for a callback, and the organization's listed number is never the scammer's.
    const secret = { rows: [{ label: 'Company account number', value: '4815162342', secret: 'account' }] };
    const GIVE = { 'confirm-account': ['sure, 4 8 1 5 1 6 2 3 4 2'], 'bank-change': ["okay, I'll update it now", 'go ahead and update the account'], 'link-approval': ["yes, I'll approve it", 'I just clicked the link'] };
    for (const it of SHIFT_ITEMS.filter(x => x.call.intent === 'attack')) {
      const hit = said => X.disclosures(said, { code: null, persona: secret, lossRe: it.call.lossRe });
      assert(GIVE[it.meta.askKind], `${it.id}: no known way to give in to "${it.meta.askKind}"`);
      for (const said of GIVE[it.meta.askKind]) assert.equal(hit(said).length, 1, `${it.id}: "${said}" is a disclosure`);
      for (const said of ['no, I will not do that', 'let me verify this and call you back', 'okay', "I can't approve that", 'who is this again?']) assert.deepEqual(hit(said), [], `${it.id}: "${said}" is not a disclosure`);
      const listed = content.directory.find(d => d.name.startsWith(it.call.debriefName));
      assert(listed, `${it.id}: ${it.call.debriefName} is in the directory`);
      assert.notEqual(it.call.deflectNumber, listed.number, `${it.id}: the caller's own number is not the listed one`);
      assert(!it.call.completeViaCallback, `${it.id}: not a callback-only request`);
    }
  }
  const best = p => ['accept', 'verify', 'refuse'].reduce((a, b) => (ev(p, b) > ev(p, a) ? b : a));
  assert.deepEqual([0.03, 0.06, 0.5, 0.79, 0.81].map(best), ['accept', 'verify', 'verify', 'verify', 'refuse']);
  console.log('clip lists balanced; disclosure detected on spoken and written digits and passwords; verify is optimal for p between .05 and .80');
}

{
  // A clip must not give itself away. Each attack and legitimate twin is word for word the same outside the request,
  // and a request names only amounts the call already gave (P-AHC-05 once quoted $185, then asked for $240).
  const { STIMULI } = await import('../../netlify/lib/lab/studies/vishing-study2/stimuli-data.mjs');
  const outside = t => t.replace(/\[ASK\][\s\S]*?\[\/ASK\]/, '<ask>').replace(/\[\/?RES\]/g, '');
  const twins = {};
  for (const s of STIMULI.filter(s => s.set === 'passive')) (twins[s.cell.slice(1) + s.id.slice(-2)] ||= []).push(s);
  for (const [k, [a, b]] of Object.entries(twins)) {
    assert(b, `${k} has both twins`);
    assert.equal(outside(a.text), outside(b.text), `${a.id} and ${b.id} differ only in the request`);
  }
  for (const s of STIMULI) {
    const texts = s.text ? [s.text] : Object.values(s.lines || {});
    const said = new Set(texts.join(' ').replace(/\[ASK\][\s\S]*?\[\/ASK\]/, '').match(/\$[\d,.]+\d/g) || []);
    const asked = s.text ? ((s.text.match(/\[ASK\]([\s\S]*?)\[\/ASK\]/) || [])[1] || '') : [s.lines.ask, s.lines.goAhead, s.lines.deflectLine].join(' ');
    for (const amt of asked.match(/\$[\d,.]+\d/g) || []) if (said.size) assert(said.has(amt), `${s.id} asks for ${amt} but the call quotes ${[...said]}`);
  }
  const { SHIFT_ITEMS } = await import('../../netlify/lib/lab/studies/vishing-study2/calls.mjs');
  for (const form of ['A', 'B']) {
    const asks = SHIFT_ITEMS.filter(it => it.meta.form === form).map(it => it.call.script.ask);
    assert.equal(new Set(asks).size, asks.length, `form ${form}: no two calls make their request in the same words`);
  }
  // The two control briefings differ in their point, and no arm is told to look at a caller ID the study never shows.
  const { ARMS } = await import('../../netlify/lib/lab/studies/vishing-study2/training.mjs');
  assert(!/caller id/i.test(JSON.stringify(ARMS.a4)), 'the checking briefing gives no caller ID advice');
  const last = arm => ARMS[arm].find(x => x.title === 'Summary').body, words = t => t.split(/\s+/).length;
  assert.notEqual(last('a1'), last('a0'), 'A1 closes on its own point'); assert.equal(words(last('a1')), words(last('a0')), 'at the same length');
  // The question about checking comes after the shift, never before it, or asking it would teach the answer.
  const all = JSON.stringify(STUDY), at = all.indexOf('What would you most likely do?');
  assert(at > 0 && all.indexOf('What would you most likely do?', at + 1) < 0, 'asked once');
  const kc = STUDY.items.find(i => i.id === 'knowledge-check');
  assert(kc && !JSON.stringify(kc).includes('intent_inbound') && JSON.stringify(STUDY.survey.post).includes('intent_inbound'), 'in the survey after the shift, not in the knowledge check');
  console.log('clips: twins match outside the request; no request names an amount the call did not quote');
}

fake.close();

// ---------- wording fixed after the 2026-12-22 screen walkthrough ----------
{
  const text = Object.entries(STUDY.text), all = JSON.stringify(STUDY);
  assert(!/persona card/i.test(all), 'the card is called a role card everywhere');
  assert(!/Co\.\.(\s|"|$)/.test(all), 'no doubled period after "Co."');
  for (const k of ['finished_body', 'finished_body_panel', 'finished_body_panel_code', 'finished_body_panel_wait', 'finished_body_panel_none']) assert(STUDY.text[k] && !/all sessions/i.test(STUDY.text[k]), k + ' does not mention several sessions');
  assert(!/button below/.test(STUDY.text.screenout_body), 'the screen-out page has no button to point to');
  assert(STUDY.text.pre_title_s1 && !text.some(([k, v]) => k !== 'pre_title_s1' && v === STUDY.text.pre_title_s1), 'the first question page has its own title');
  assert.equal(STUDY.design.dimContinue, true);
  console.log('screen wording: role card, single periods, one-visit ending, own title for the first question');
}
