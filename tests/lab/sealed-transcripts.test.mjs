// Conversation text at rest. With a study key, a finished chat or call is stored as sealed tokens (the text is sealed when the
// item is submitted, because the server reads earlier turns while the conversation runs); without a key nothing changes.
// Also: a replaced key's tokens are accepted for a grace window, the bonus file shows real IDs only in the browser, and the call
// templates name the outside services in their consent text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cleanAnswers } from '../../netlify/lib/lab/engine.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import * as SL from '../../netlify/lib/lab/seal.mjs';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import { TEMPLATES } from '../../netlify/lib/lab/templates.mjs';
import { memStore } from './memstore.mjs';
import { rewriteIfPresent } from '../../netlify/lib/lab/store.mjs';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const KEYS = { ANTHROPIC_API_KEY: 'test-anthropic' };
const llm = async (url, init) => {
  const body = JSON.parse(init.body);
  if (new URL(url).hostname !== 'api.anthropic.com') throw new Error('unexpected request to ' + url);
  return Response.json({ content: [{ type: 'text', text: 'Reply to: ' + body.messages.at(-1).content }], stop_reason: 'end_turn', model: body.model });
};
async function setup(typeId, template, { key, edit, env = KEYS } = {}) {
  const type = TYPES[typeId], store = memStore(), study = { id: 'st-' + typeId, name: 'Test', type: typeId, codePrefix: 'TS', seedId: 'st-v1', template };
  const S = { store, type, study, env, fetchImpl: llm };
  const c = C.normalize({ ...C.defaultContent(type), ...TEMPLATES[template].content() }, type);
  if (edit) edit(c);
  C.normalize(c, type);
  assert.deepEqual(C.validateContent(c, type), []);
  assert(!(await C.saveContent(store, type, c, 'Tester', 0)).error);
  C.clearContentCache(store);
  const keys = key ? SL.generateKeys('t') : null;
  if (keys) await SL.setSealKey(store, keys.publicKey, { name: 'Tester' });
  return { S, store, type, keys };
}
async function person(S, cond) {
  const p = await E.createTestParticipant(S, cond), code = p.code;
  await E.consent(S, code, true);
  let plan = await E.startSession(S, code);
  if (plan.surveyPre && plan.surveyPre.length && !plan.preDone) {
    await E.saveSurvey(S, code, plan.session || 1, 'pre', { answers: Object.fromEntries(plan.surveyPre.filter(q => q.type === 'scale').map(q => [q.id, 4])) });
    plan = await E.startSession(S, code);
  }
  return { code, plan };
}
const all = async (store, prefix) => Promise.all((await store.list(prefix)).sort().map(async k => [k, await store.get(k)]));
const text = v => JSON.stringify(v);

// ---------- chat: sealed at rest with a key, readable without ----------
for (const withKey of [false, true]) {
  const { S, store, type, keys } = await setup('chatbot', 'chatbot-empathy', { key: withKey });
  const { code } = await person(S, 'control'), at = { session: 1, index: 0 }, R = type.routes;
  const MSG = 'My manager keeps moving deadlines and I cannot sleep.';
  const t0 = await R['chat/turn'](S, code, { ...at, seq: 0, text: MSG }, 1000);
  assert.equal(t0.user, MSG, 'the page gets the readable turn while the conversation runs');
  const mid = await all(store, `chats/${code}/`);
  assert(mid.every(([, v]) => !SL.isSealed(v.user) && !SL.isSealed(v.bot)), 'turns are readable during the conversation (the next reply needs them)');
  const t1 = await R['chat/turn'](S, code, { ...at, seq: 1, text: 'Second message' }, 2000);
  assert(t1.bot.startsWith('Reply to:'), 'the second reply is written from the earlier turns');
  const saved = await E.saveTrial(S, code, 1, 0, { answers: {}, rtMs: 1000, chat: { ended: 'user', chatMs: 5000 } });
  assert(saved.ok, JSON.stringify(saved));
  const turns = await all(store, `chats/${code}/`);
  assert.equal(turns.length, 2);
  if (!withKey) assert(turns.every(([, v]) => v.user && !SL.isSealed(v.user) && !SL.isSealed(v.bot)), 'without a key the text stays as it was');
  else {
    assert(turns.every(([, v]) => SL.isSealed(v.user) && SL.isSealed(v.bot)), 'with a key every message is sealed at rest');
    assert(!text(turns).includes('deadlines') && !text(turns).includes('Reply to'), 'no readable conversation text remains in the stored turns');
    assert.equal(SL.unseal(turns[0][1].user, keys.privateKey), MSG, 'the key opens the message');
    assert(typeof turns[0][1].userWords === 'number' && turns[0][1].input === 'text', 'counts and flags stay readable');
    const again = await E.saveTrial(S, code, 1, 0, { answers: {}, rtMs: 1000 });
    assert(again.ok && again.repeat, 'a repeated save is accepted');
    assert.deepEqual(await all(store, `chats/${code}/`), turns, 'sealing twice changes nothing');
    assert.equal((await R['chat/state'](S, code, at)).error, 'chat_over', 'a submitted conversation is closed');
    const out = await type.adminRoutes['chat.csv'].handler(S, { audit: async () => {} });
    assert(out.csv.includes('sealed:v1:') && !out.csv.includes('deadlines'), 'the export passes sealed values through for the browser to open');
    const rec = await store.get(`data/${code}/s1/t0`);
    assert.equal(rec.data.chatServer.turns, 2, 'the summary was computed from the readable turns');
  }
  if (!withKey) { const out = await type.adminRoutes['chat.csv'].handler(S, { audit: async () => {} }); assert(out.csv.includes('deadlines'), 'plain export without a key'); }
}
console.log('chat: sealed at rest with a key, unchanged without one, safe to run twice');

// ---------- calls: sealed at rest with a key; the summary reads the same ----------
async function oneCall(withKey, edit) {
  const ctx = await setup('multimodal', 'voice-call', { key: withKey, env: {}, edit });
  const { S, store, type } = ctx, { code, plan } = await person(S, 'main'), R = type.routes;
  const idx = plan.trials.findIndex(t => t.item && t.item.kind === 'call'); assert(idx >= 0, 'the template has a call');
  const at = { session: 1, index: idx };
  assert(!(await R['call/turn'](S, code, { ...at, seq: 0, kind: 'answer' }, 1000)).error);
  const say = await R['call/turn'](S, code, { ...at, seq: 1, kind: 'say', said: 'Hello, who is this?' }, 2000); assert(!say.error, text(say));
  assert(!(await R['call/turn'](S, code, { ...at, seq: 2, kind: 'hangup' }, 3000)).error);
  const tag = `${code}/s1/t${idx}`, before = await all(store, `calls/${tag}/`);
  const trial = plan.trials[idx], summaryBefore = await type.callSummaryFor?.(S, tag, trial);
  const saved = await E.saveTrial(S, code, 1, idx, { answers: {}, rtMs: 1000 }); assert(saved.ok, text(saved));
  return { ...ctx, code, idx, tag, before, after: await all(store, `calls/${tag}/`), trial, summaryBefore };
}
{
  const plain = await oneCall(false);
  assert(plain.after.some(([, v]) => v.heard === 'Hello, who is this?'), 'without a key the call text stays readable');
  const sealed = await oneCall(true);
  assert(sealed.before.some(([, v]) => v.heard === 'Hello, who is this?'), 'readable while the call runs');
  const ts = sealed.after.filter(([, v]) => v.heard || v.say);
  assert(ts.length >= 2 && ts.every(([, v]) => (!v.heard || SL.isSealed(v.heard)) && (!v.say || SL.isSealed(v.say))), 'with a key the call text is sealed at rest');
  assert(!text(sealed.after).includes('who is this'), 'no readable call text remains');
  const first = sealed.after.find(([, v]) => v.heard)[1];
  assert.equal(SL.unseal(first.heard, sealed.keys.privateKey), 'Hello, who is this?');
  assert(first.after && typeof first.after.state === 'string', 'the call state stays readable');
  const { callSummary } = await import('../../netlify/lib/lab/types/multimodal.mjs');
  const sum = await callSummary(sealed.S, sealed.tag, sealed.trial, null), sum0 = await callSummary(plain.S, plain.tag, plain.trial, null);
  assert.deepEqual({ ...sum, callStartAt: 0, medianServerMs: 0 }, { ...sum0, callStartAt: 0, medianServerMs: 0 }, 'the summary reads sealed turns the same way');
  const csv = await sealed.type.adminRoutes['calls.csv'].handler(sealed.S);
  assert(csv.csv.includes('sealed:v1:') && !csv.csv.includes('who is this'), 'calls.csv passes sealed values through');
  // A study that shows a debrief keeps scored calls readable (the participant is shown their own transcript).
  const deb = await oneCall(true, c => { c.debrief = { title: 'About', body: 'Debrief text' }; c.items.filter(i => i.kind === 'call').forEach(i => { i.call.scored = true; }); });
  assert(deb.trial.item.call.scored, 'the edited call is scored'); assert(deb.after.some(([, v]) => v.heard === 'Hello, who is this?'), 'a scored call in a debrief study stays readable');
  console.log('calls: sealed at rest with a key, readable without, summary and export tolerate sealed turns');
}

// ---------- readers tolerate sealed turns ----------
{
  const { S, store, type, keys } = await setup('multimodal', 'voice-call', { key: true, env: {} });
  const seal = SL.sealer(keys.publicKey), { code } = await person(S, 'main');
  await store.set(`calls/${code}/s1/t0/000`, { seq: 0, kind: 'say', at: 1, heard: seal('private words'), say: seal('caller words'), after: { state: 'ask' } });
  const db = await type.routes.debrief(S, code);
  assert(!db.error && !text(db).includes('sealed:v1'), 'the debrief never shows a token as if it were text');
}

// ---------- key rotation: the previous key is accepted for a grace window ----------
{
  const store = memStore(), A = SL.generateKeys('a'), B = SL.generateKeys('b'), t0 = 1_000_000;
  await SL.setSealKey(store, A.publicKey, { name: 'T' }, t0);
  await SL.setSealKey(store, B.publicKey, { name: 'T' }, t0 + 5000);
  const meta = await store.get('meta/seal');
  assert.equal(meta.kid, B.privateKey.kid); assert.equal(meta.previous.at(-1).kid, A.privateKey.kid);
  assert.equal(meta.previous.at(-1).until, t0 + 5000 + SL.KEY_GRACE_MS, 'the grace end is stored with the previous key');
  const g = SL.graceOf(meta), s = SL.sealer(B.publicKey, { previous: g }), old = SL.sealer(A.publicKey)('typed before the change');
  assert(s.accepts(old, undefined, t0 + 6000), 'a value sealed with the previous key is accepted inside the window');
  assert(s.accepts(old, undefined, g.until - 1));
  assert(!s.accepts(old, undefined, g.until), 'and refused after it');
  assert(s.accepts(s('new'), undefined, g.until + 1), 'the current key is always accepted');
  assert(!SL.sealer(B.publicKey).accepts(old, undefined, t0 + 6000), 'without a recorded previous key nothing extra is accepted');
  const C2 = SL.generateKeys('c');
  assert(!s.accepts(SL.sealer(C2.publicKey)('x'), undefined, t0 + 6000), 'an unrelated key is refused');
  await SL.setSealKey(store, C2.publicKey, { name: 'T' }, t0 + 10000);
  assert.equal(SL.graceOf(await store.get('meta/seal')).kid, B.privateKey.kid, 'only the most recent previous key has a window');
  // Through the sealer a request uses (sealerFor reads meta/seal), with the real clock.
  const now = Date.now(), st2 = memStore();
  await SL.setSealKey(st2, A.publicKey, { name: 'T' }, now - 3600e3); await SL.setSealKey(st2, B.publicKey, { name: 'T' }, now - 3600e3 + 1);
  const sf = await SL.sealerFor({ store: st2 });
  assert(sf.accepts(SL.sealer(A.publicKey)('in flight')), 'a browser value sealed just before the change is kept');
  const st3 = memStore();
  await SL.setSealKey(st3, A.publicKey, { name: 'T' }, now - 30 * 3600e3); await SL.setSealKey(st3, B.publicKey, { name: 'T' }, now - 25 * 3600e3);
  assert(!(await SL.sealerFor({ store: st3 })).accepts(SL.sealer(A.publicKey)('too old')), 'after 24 hours it is refused');
  // The line the brief names: cleanAnswers keeps a text answer sealed with the previous key inside the window, drops it after.
  const q = [{ id: 'why', type: 'text' }], v = SL.sealer(A.publicKey)('typed before the change');
  const inWin = SL.sealer(B.publicKey, { previous: { kid: A.privateKey.kid, until: Date.now() + 1000 } }), outWin = SL.sealer(B.publicKey, { previous: { kid: A.privateKey.kid, until: Date.now() - 1000 } });
  assert.equal(cleanAnswers({ why: v }, q, { seal: inWin }).why, v, 'cleanAnswers keeps an in-flight value sealed with the previous key');
  { const late = cleanAnswers({ why: v, other: 'kept' }, [...q, { id: 'other', type: 'text' }], { seal: outWin });
    assert(!('why' in late), 'after the window the value is dropped: not stored as an unreadable token, not stored as text');
    assert.equal(SL.unseal(late.other, B.privateKey), 'kept', 'and only that value: the rest of the answer is kept (sealed with the current key)'); }
  console.log('key rotation: previous key accepted for 24 hours, refused after');
}

// ---------- a screen-out on a submitted item is kept even when sealing fails the first time ----------
{
  const ctx = await setup('multimodal', 'voice-call', { key: true, env: {} }), { S, store } = ctx, real = S.type, R = real.routes;
  let fails = 1, sealCalls = 0;
  const { code, plan } = await person(S, 'main');
  const idx = plan.trials.findIndex(t => t.item && t.item.kind === 'call'); assert(idx >= 0);
  const at = { session: 1, index: idx };
  assert(!(await R['call/turn'](S, code, { ...at, seq: 0, kind: 'answer' }, 1000)).error);
  assert(!(await R['call/turn'](S, code, { ...at, seq: 1, kind: 'say', said: 'Hello?' }, 2000)).error);
  assert(!(await R['call/turn'](S, code, { ...at, seq: 2, kind: 'hangup' }, 3000)).error);
  S.type = { ...real, screenOutReason: (rec, t) => (t && t.item && t.item.kind === 'call' ? 'test_gate' : real.screenOutReason(rec, t)), sealAfterSave: async (...a) => { sealCalls++; if (fails-- > 0) throw new Error('sealing unavailable'); return real.sealAfterSave(...a); } };
  await assert.rejects(E.saveTrial(S, code, 1, idx, { answers: {}, rtMs: 1000 }), /sealing unavailable/, 'the first save fails while sealing');
  const again = await E.saveTrial(S, code, 1, idx, { answers: {}, rtMs: 1000 });
  assert(again.ok && again.repeat, 'the re-send takes the repeat path: ' + text(again));
  assert.equal(sealCalls, 2, 'and seals that time');
  assert.equal(((await E.loadParticipant(S, code)).screenedOut || {}).reason, 'test_gate', 'the participant is screened out all the same');
  const turns = await all(store, `calls/${code}/s1/t${idx}/`); assert(turns.some(([, v]) => v.say && SL.isSealed(v.say)), 'and the call text is sealed by the re-send');
  S.type = real;
  console.log('screen-out: kept when sealing fails on the first try');
}

// ---------- sealing a turn never brings back one that was deleted meanwhile ----------
{
  const st = memStore({ latency: 0, name: 'rw' }), seal = SL.sealer(SL.generateKeys('r').publicKey);
  await st.set('chats/A1/s1/t0/1', { user: 'hello', at: 1 });
  assert.equal(await rewriteIfPresent(st, 'chats/A1/s1/t0/1', v => SL.sealFields(seal, v, ['user'])), true);
  const sealed = await st.get('chats/A1/s1/t0/1'); assert(SL.isSealed(sealed.user) && sealed.at === 1 && !('updatedAt' in sealed), 'sealed in place, no fields added');
  await st.set('chats/A1/s1/t0/2', { user: 'bye', at: 2 });
  const racing = { ...st, getMeta: async k => { const r = await st.getMeta(k); await st.delete(k); return r; } };   // a withdrawal lands between read and write
  assert.equal(await rewriteIfPresent(racing, 'chats/A1/s1/t0/2', v => SL.sealFields(seal, v, ['user'])), false);
  assert.equal(await st.get('chats/A1/s1/t0/2'), null, 'the deleted turn stays deleted');
  let n = 0; const edited = { ...st, getMeta: async k => { const r = await st.getMeta(k); if (!n++) await st.set(k, { user: 'edited', at: 3 }); return r; } };
  await st.set('chats/A1/s1/t0/3', { user: 'first', at: 3 });
  await rewriteIfPresent(edited, 'chats/A1/s1/t0/3', v => SL.sealFields(seal, v, ['user']));
  assert(SL.isSealed((await st.get('chats/A1/s1/t0/3')).user), 'a record changed meanwhile is read again and sealed');
  const src = ['types/chatbot.mjs', 'types/multimodal.mjs'].map(f => readFileSync(here('../../netlify/lib/lab/' + f), 'utf8'));
  for (const t of src) assert(/rewriteIfPresent\(S\.store, k, v => sealFields/.test(t) && !/sealFields\(seal, v, [^)]*\);\s*\n\s*if \(out\) await S\.store\.set/.test(t), 'the conversation and call sealing use it');
  console.log('sealing a turn: in place, never brings back a deleted turn');
}

// ---------- bonus file ----------
{
  for (const withKey of [false, true]) {
    const { S, store, type, keys } = await setup('multimodal', 'voice-call', { key: withKey, env: {}, edit: c => { c.payoff = { ...(c.payoff || {}), centsPerPoint: 10 }; } });
    const seal = keys ? SL.sealer(keys.publicKey) : x => x, ids = { A1: 'PANELA1', B2: 'PANELB2' };
    for (const [code, id, pts] of [['A1', ids.A1, 30], ['B2', ids.B2, 50], ['C3', 'PANELC3', -5]]) {
      await store.set(`participants/${code}`, { code });
      await store.set(`contact/${code}`, { panelId: seal(id) });
      await store.set(`data/${code}/s1/t0`, { data: { callServer: { points: pts } } });
    }
    const out = await type.adminRoutes['bonus.csv'].handler(S, { audit: async () => {} });
    const lines = out.csv.trim().split('\n').sort();
    if (!withKey) assert.deepEqual(lines, ['PANELA1,3.00', 'PANELB2,5.00'], 'without a key the file is the plain participant_id,amount list');
    else {
      assert(lines.length === 2 && lines.every(l => l.startsWith('sealed:v1:')) && !out.csv.includes('PANEL'), 'with a key the server writes sealed IDs');
      assert.deepEqual(lines.map(l => SL.unseal(l.split(',')[0], keys.privateKey)).sort(), ['PANELA1', 'PANELB2'], 'the key opens them');
      assert.deepEqual(lines.map(l => l.split(',')[1]).sort(), ['3.00', '5.00']);
    }
  }
  console.log('bonus file: plain without a key, sealed IDs with one');
}

// ---------- the console saves a bonus file only with real IDs ----------
{
  const src = readFileSync(here('../../static/lab/engine/admin.js'), 'utf8'), a = src.indexOf('function saveFile('), b = src.indexOf('function saveRaw(');
  assert(a > 0 && b > a);
  const saved = [], errs = [];
  const mk = loaded => {
    const LabSeal = { RE: /sealed:v1:[0-9a-f]{16}:[A-Za-z0-9_-]{80,}/g, loaded: () => loaded, openText: async t => ({ text: t.replace(/sealed:v1:[^,]+/g, 'PANELA1'), opened: 1, other: 0 }) };
    return new Function('LabSeal', 'saveRaw', 'err', 'Blob', 'window', `${src.slice(a, b)}; return saveFile;`)(LabSeal, (d, n) => saved.push([d, n]), m => errs.push(m), Blob, { LabSeal });
  };
  const keys = SL.generateKeys('t'), tok = SL.sealer(keys.publicKey)('PANELA1'), csv = `${tok},3.00\n`;
  const locked = mk(false); locked(csv, 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 5));
  assert.equal(saved.length, 0, 'a locked key saves nothing'); assert(/Load the study/.test(errs.at(-1)), 'and says to load the key');
  const ok = mk(true); ok(csv, 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 5));
  assert.equal(saved.length, 1); assert.equal(await saved[0][0].text(), 'PANELA1,3.00\n', 'with the key loaded the file has the real IDs');
  const plainOk = mk(false); plainOk('PANELA1,3.00\n', 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 5));
  assert.equal(saved.length, 2, 'a plain file is saved as it is');
  // After a key change some IDs need the older key file: those lines are left out (never saved as tokens) and counted.
  const mixedSeal = SL.sealer(SL.generateKeys('o').publicKey), mixed = `${tok},3.00\n${mixedSeal('PANELB2')},5.00\n`;
  const half = (() => { const LabSeal = { RE: /sealed:v1:[0-9a-f]{16}:[A-Za-z0-9_-]{80,}/g, loaded: () => true, openText: async x => ({ text: x.replace(tok, 'PANELA1'), opened: 1, other: 1 }) };
    return new Function('LabSeal', 'saveRaw', 'err', 'Blob', 'window', `${src.slice(a, b)}; return saveFile;`)(LabSeal, (d, n) => saved.push([d, n]), m => errs.push(m), Blob, { LabSeal }); })();
  const before = saved.length; half(mixed, 's_prolific_bonus_2026-11-30.csv', 'text/csv'); await new Promise(r => setTimeout(r, 5));
  assert.equal(saved.length, before + 1); assert.equal(await saved.at(-1)[0].text(), 'PANELA1,3.00\n', 'only lines with real IDs are saved');
  assert(/different key/.test(errs.at(-1)), 'and the researcher is told how many are missing');
  const other = mk(false); other(csv, 'chat.csv', 'text/csv'); await new Promise(r => setTimeout(r, 5));
  assert.equal(saved.length, before + 2, 'other exports are still saved raw with a note when the key is locked');
  // Two key files after a key change: each person is in exactly one of the two downloads, never both.
  {
    const KA = SL.generateKeys('ka'), KB = SL.generateKeys('kb'), sa = SL.sealer(KA.publicKey), sb = SL.sealer(KB.publicKey);
    const file = `PANELP1,1.00\n${sa('PANELA1')},2.00\n${sb('PANELB1')},3.00\n`;
    const RE = /sealed:v1:[0-9a-f]{16}:[A-Za-z0-9_-]{80,}/g;
    const withKey = (K, current) => {
      const LabSeal = { RE, loaded: () => ({ kid: K.privateKey.kid }), openText: async x => { const o = SL.unsealText(x, K.privateKey); return { text: o.text, opened: o.opened, other: o.other }; } };
      const getJSON = async p => (p === 'seal' ? { enabled: true, kid: current } : null);
      return new Function('LabSeal', 'saveRaw', 'err', 'Blob', 'window', 'getJSON', `${src.slice(a, b)}; return saveFile;`)(LabSeal, (d, n) => saved.push([d, n]), m => errs.push(m), Blob, { LabSeal }, getJSON);
    };
    const cur = KB.privateKey.kid;
    const n0 = saved.length; withKey(KB, cur)(file, 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 20));
    assert.equal(saved.length, n0 + 1); const fb = await saved.at(-1)[0].text();
    assert.equal(fb, 'PANELP1,1.00\nPANELB1,3.00\n', 'the current key file has its own IDs and those stored before encryption');
    assert(/1 participant ID is encrypted with a different key/.test(errs.at(-1)), 'and says one is in the other file');
    withKey(KA, cur)(file, 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 20));
    assert.equal(saved.length, n0 + 2); const fa = await saved.at(-1)[0].text();
    assert.equal(fa, 'PANELA1,2.00\n', 'the older key file has only the IDs it opened');
    assert(/only in the file downloaded with the current key/.test(errs.at(-1)), 'and says why the others are not repeated');
    const ids = (fa + fb).trim().split('\n').map(l => l.split(',')[0]);
    assert.deepEqual(ids.sort(), ['PANELA1', 'PANELB1', 'PANELP1'], 'together the two files list everyone exactly once');
    withKey(KA, null)(`PANELP1,1.00\n${sa('PANELA1')},2.00\n`, 's_prolific_bonus.csv', 'text/csv'); await new Promise(r => setTimeout(r, 20));
    assert.equal(await saved.at(-1)[0].text(), 'PANELP1,1.00\nPANELA1,2.00\n', 'with sealing now off, the loaded key file is the only one, so it lists everyone');
  }
  console.log('console: bonus file refused while the key is locked');
}

// ---------- consent text names the outside services ----------
{
  for (const id of ['voice-call', 'vishing-training']) {
    const t = (TEMPLATES[id].content().consent.paragraphs || []).join(' ');
    assert(/Anthropic/.test(t) && /speech servers/.test(t) && /browser/.test(t), id + ': the consent text names the services that receive the call');
  }
  assert(/Anthropic/.test(TEMPLATES['chatbot-empathy'].content().consent.paragraphs.join(' ')), 'the chatbot template already names its services');
  const admin = readFileSync(here('../../static/lab/engine/admin.js'), 'utf8');
  assert(/name those services/.test(admin), 'the console reminds researchers where consent is edited');
  console.log('consent: templates that use outside services name them');
}
