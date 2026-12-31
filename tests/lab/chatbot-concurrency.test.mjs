// Chatbot studies when a class uses them at the same moment. Arm assignment: Netlify Blobs lists keys that are a few
// seconds old (README, "Assumptions"), so minimization, which counts arms by listing their markers, sees stale counts:
// everyone arriving together reads the same numbers. With design.randomization = { method: 'blocks' } each sign-up
// claims the next slot of a list fixed in advance by a write-once key, so the arms follow the list exactly.
import assert from 'node:assert/strict';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as C from '../../netlify/lib/lab/content.mjs';
import { allocationList } from '../../netlify/lib/lab/types/multimodal-study.mjs';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import { TEMPLATES } from '../../netlify/lib/lab/templates.mjs';
import { memStore } from './memstore.mjs';

const type = TYPES.chatbot;
const ARMS = type.conditionsOf(C.normalize(structuredClone(TEMPLATES['chatbot-empathy'].content()), type));
assert.equal(ARMS.length, 4, 'the template has four arms');

// A store whose listing leaves out keys written in the last lagMs (gets and writes are immediate, as on Blobs).
function laggedStore(lagMs, opts = {}) {
  const s = memStore({ latency: 2, ...opts }), born = new Map(), set = s.set, setIf = s.setIf, list = s.list;
  s.set = async (k, v) => { if (!born.has(k)) born.set(k, Date.now()); return set(k, v); };
  s.setIf = async (k, v, c) => { const ok = await setIf(k, v, c); if (ok && !born.has(k)) born.set(k, Date.now()); return ok; };
  s.list = async p => (await list(p)).filter(k => Date.now() - (born.get(k) ?? 0) >= lagMs);
  return s;
}

async function study(store, randomization, id = 'chat-blk') {
  const c = C.normalize(structuredClone(TEMPLATES['chatbot-empathy'].content()), type);
  if (randomization) c.design.randomization = randomization;
  const r = await C.saveContent(store, type, c, 'T', 0);
  assert(r.ok, JSON.stringify(r.errors));
  return { S: { store, type, study: { id, name: id, type: 'chatbot', codePrefix: 'CB' } }, c: await C.getContent(store, type) };
}
const signUp = S => E.createParticipants(S, 1, { gapDays: 0, label: 'access-code', selfSignup: true }).then(r => r.created[0]);
const counts = ps => Object.fromEntries(ARMS.map(a => [a, ps.filter(p => p.condition === a).length]));
const spread = n => Math.max(...Object.values(n)) - Math.min(...Object.values(n));

// 1. Minimization under a lagging listing: three people sign up one by one (long enough apart to be listed), then 40
//    arrive together. All 40 read the same counts and split between whichever arms were tied lowest.
{
  const { S } = await study(laggedStore(5000), null);
  const first = [];
  for (let i = 0; i < 3; i++) first.push(await signUp(S));
  // the three are not listed yet either, so put the clock past the lag for them
  const realNow = Date.now; Date.now = () => realNow() + 6000;
  try {
    const burst = await Promise.all(Array.from({ length: 40 }, () => signUp(S)));
    const n = counts([...first, ...burst]);
    // whichever arms are tied lowest take the whole class (seen: 1 / 19 / 21 / 2); never within the 2 a study needs
    assert(spread(n) >= 10, `minimization piles a simultaneous class into the tied-lowest arms: ${JSON.stringify(n)}`);
    assert.deepEqual(await S.store.list('alloc-arm/'), [], 'no randomization set: no slots are claimed (behaviour unchanged)');
    console.log('minimization, 3 then 40 at once, 5 s listing lag:', JSON.stringify(n));
  } finally { Date.now = realNow; }
}

// 2. Permuted blocks under the same lag: 80 at once follow the first 80 slots of the list exactly.
{
  const { S, c } = await study(laggedStore(5000), { method: 'blocks', blockSize: 8, seed: 'class-2027' });
  const list = allocationList(c);
  const burst = await Promise.all(Array.from({ length: 80 }, () => signUp(S)));
  assert(burst.every(p => p && ARMS.includes(p.condition)), 'everyone has an arm');
  const slots = await Promise.all(Array.from({ length: 80 }, (_, k) => S.store.get(`alloc-arm/${String(k).padStart(6, '0')}`)));
  assert(slots.every(Boolean), 'slots 1-80 are all taken, with no gaps');
  assert.equal(new Set(slots.map(s => s.code)).size, 80, 'no slot is held twice');
  for (const p of burst) {
    const mine = slots.find(s => s.code === p.code);
    assert(mine && mine.arm === p.condition, 'each participant has the arm of the slot they hold');
    assert(await S.store.get(`cond/${p.condition}/${p.code}`), 'the cond/ marker is written');
  }
  const n = counts(burst);
  for (const a of ARMS) assert.equal(n[a], list.slice(0, 80).filter(x => x === a).length);
  assert.equal(spread(n), 0, '80 = ten full blocks of 8: exactly 20 per arm');
  console.log('permuted blocks, 80 at once, 5 s listing lag:', JSON.stringify(n));
  // 3. one more and a partial block: never more than blockSize / arms apart
  const more = await Promise.all(Array.from({ length: 5 }, () => signUp(S)));
  assert(spread(counts([...burst, ...more])) <= 2, 'a partial block stays within 2');
}

// 4. A non-atomic store (lossy create-if-absent): the read-back still gives everyone a distinct slot.
{
  const { S } = await study(laggedStore(5000, { lossyCas: true }), { method: 'blocks', blockSize: 4, seed: 'lossy' });
  const ps = await Promise.all(Array.from({ length: 20 }, () => signUp(S)));
  const keys = await Promise.all(Array.from({ length: 40 }, (_, k) => S.store.get(`alloc-arm/${String(k).padStart(6, '0')}`)));
  const holders = keys.filter(Boolean).map(s => s.code);
  for (const p of ps) assert.equal(holders.filter(h => h === p.code).length >= 1, true, 'every participant holds a slot');
  console.log('permuted blocks on a lossy store: 20 at once, all hold a slot');
}

// 5. Staff-made codes in one request (pre-issued codes): one list, in order, with few storage calls.
{
  const store = laggedStore(5000), { S, c } = await study(store, { method: 'blocks', blockSize: 4, seed: 'codes' }, 'chat-codes');
  const before = store.calls;
  const { created } = await E.createParticipants(S, 60, { gapDays: 0 });
  assert.deepEqual(created.map(p => p.condition), allocationList(c).slice(0, 60), 'codes take slots 1-60 in order');
  assert(store.calls - before < 60 * 12, `bounded storage calls for 60 codes: ${store.calls - before}`);
}

// 6. Test participants (preview) keep their own list and never use a real slot.
{
  const { S } = await study(laggedStore(0), { method: 'blocks', blockSize: 4, seed: 't' }, 'chat-test');
  await E.createParticipants(S, 3, { gapDays: 0, test: true });
  assert.equal((await S.store.list('alloc-arm/')).length, 0);
  assert.equal((await S.store.list('alloc-arm-test/')).length, 3);
  const fixed = await E.createParticipants(S, 1, { gapDays: 0, test: true, condition: ARMS[3] });
  assert.equal(fixed.created[0].condition, ARMS[3], 'previewing one arm still fixes the arm');
}

// 7. Validation, and the allocation list for the preregistration.
{
  const bad = async (rz, quota) => {
    const c = C.normalize(structuredClone(TEMPLATES['chatbot-empathy'].content()), type);
    c.design.randomization = rz; if (quota) c.enrollment.quota = { ...c.enrollment.quota, ...quota };
    const r = await C.saveContent(memStore(), type, c, 'T', 0);
    return r.ok ? [] : r.errors;
  };
  assert((await bad({ method: 'blocks', blockSize: 6, seed: 's' })).some(x => /multiple of the 4 arms/.test(x)), 'block size must be a multiple of the arms');
  assert((await bad({ method: 'blocks', blockSize: 8 })).some(x => /seed/.test(x)), 'a seed is required');
  assert((await bad({ method: 'random', blockSize: 8, seed: 's' })).length > 0, 'only blocks');
  assert((await bad({ method: 'blocks', blockSize: 8, seed: 's' }, { total: 100 })).some(x => /quota/.test(x)), 'no caps with blocks');
  assert.deepEqual(await bad({ method: 'blocks', blockSize: 8, seed: 's' }), [], 'a valid setting saves');

  const { S, c } = await study(memStore(), { method: 'blocks', blockSize: 8, seed: 'prereg' }, 'chat-csv');
  await Promise.all(Array.from({ length: 3 }, () => signUp(S)));
  const h = type.adminRoutes['allocation.csv'].handler;
  assert.equal((await h(S, { who: { role: 'editor' } })).error, 'lab_owner_only', 'editors cannot see the next arm');
  assert.equal((await h(S, { who: { role: 'owner' } })).error, 'lab_owner_only', 'nor can a study owner who is not a lab owner');
  const r = await h(S, { who: { role: 'owner', labOwner: true } });
  const rows = r.csv.trim().split('\n');
  assert.equal(rows[0], 'slot,block,arm,used');
  assert.equal(rows.length - 1, allocationList(c).length);
  assert.deepEqual(rows.slice(1, 5).map(x => x.split(',')[3]), ['1', '1', '1', '0'], 'the first three slots are marked used');
  const none = await h((await study(memStore(), null, 'chat-min')).S, { who: { labOwner: true } });
  assert.equal(none.status, 400);
}

// 8. A quick second message on a store whose listing lags: accepted, and the model is given the first turn.
{
  const { S } = await study(laggedStore(5000), null, 'chat-quick');
  const sent = [];
  S.env = { ANTHROPIC_API_KEY: 'stub' };
  S.fetchImpl = async (url, init) => { const b = JSON.parse(init.body); sent.push(b.messages); return Response.json({ content: [{ type: 'text', text: 'Reply ' + sent.length }], stop_reason: 'end_turn', model: b.model }); };
  const p = await signUp(S);
  await E.consent(S, p.code, true);
  let plan = await E.startSession(S, p.code);
  if (plan.surveyPre && plan.surveyPre.length && !plan.preDone) {
    await E.saveSurvey(S, p.code, plan.session || 1, 'pre', { answers: Object.fromEntries(plan.surveyPre.filter(q => q.type === 'scale').map(q => [q.id, 4])) });
    plan = await E.startSession(S, p.code);
  }
  const at = { session: plan.session || 1, index: 0 }, R = type.routes;
  const t0 = await R['chat/turn'](S, p.code, { ...at, seq: 0, text: 'First message' }, 1000);
  assert(!t0.error, JSON.stringify(t0));
  const t1 = await R['chat/turn'](S, p.code, { ...at, seq: 1, text: 'Second, right away' }, 1500);
  assert(!t1.error, 'a second message within the listing lag is accepted: ' + JSON.stringify(t1));
  assert(JSON.stringify(sent[1]).includes('First message') && JSON.stringify(sent[1]).includes('Reply 1'), 'the model is given the first turn');
  const state = await R['chat/state'](S, p.code, at);
  assert.equal(state.turns.length, 2, 'a reload shows both turns at once');
  const saved = await E.saveTrial(S, p.code, at.session, 0, { answers: {}, rtMs: 1000, chat: { ended: 'user', chatMs: 5000 } });
  assert(saved.ok, JSON.stringify(saved));
  console.log('chat turns read by key: a quick second message is accepted and the model sees the first');
}

// 9. Two sign-ins for the same person at the same moment claim one slot, not two.
{
  const { S } = await study(laggedStore(5000), { method: 'blocks', blockSize: 4, seed: 'dup' }, 'chat-dup');
  const twice = await Promise.all([0, 1].map(() => E.enroll(S, ['P-same-person'], { gapDays: 0, selfSignup: true }, Date.now(), Math.random)));
  assert.equal(twice[0][0].condition, twice[1][0].condition, 'both requests return the same arm');
  const slots = (await Promise.all(Array.from({ length: 4 }, (_, k) => S.store.get(`alloc-arm/${String(k).padStart(6, '0')}`)))).filter(Boolean);
  assert.equal(slots.length, 1, 'one slot claimed');
  const next = await signUp(S);
  assert(next.condition, 'the next person takes the next slot');
  console.log('two simultaneous sign-ins for one person: one slot');
}

// 10. Once a real participant exists, the randomization setting cannot be changed, added or removed by a save.
{
  const { S } = await study(memStore(), { method: 'blocks', blockSize: 4, seed: 'locked' }, 'chat-lock');
  const edit = async rz => { const c = await C.getContent(S.store, type); c.design.randomization = rz; return C.saveContent(S.store, type, c, 'T', c.version); };
  assert((await edit({ method: 'blocks', blockSize: 8, seed: 'locked' })).ok, 'no participants yet: a change saves');
  await E.createParticipants(S, 1, { gapDays: 0, test: true });
  assert((await edit({ method: 'blocks', blockSize: 8, seed: 'still-ok' })).ok, 'test participants only: a change still saves');
  await signUp(S);
  assert.equal((await edit({ method: 'blocks', blockSize: 8, seed: 'new-seed' })).error, 'randomization_locked', 'a new seed is refused');
  assert.equal((await edit(undefined)).error, 'randomization_locked', 'removing it is refused');
  const same = await C.getContent(S.store, type); same.chat.scenario = same.chat.scenario + ' Edited.';
  assert((await C.saveContent(S.store, type, same, 'T', same.version)).ok, 'other edits still save');
  const { S: M } = await study(memStore(), null, 'chat-lock2');
  await signUp(M);
  const c2 = await C.getContent(M.store, type); c2.design.randomization = { method: 'blocks', blockSize: 4, seed: 'late' };
  assert.equal((await C.saveContent(M.store, type, c2, 'T', c2.version)).error, 'randomization_locked', 'switching a running study to blocks is refused');
  console.log('randomization: locked once real participants exist');
}

console.log('chatbot concurrency: ok');
