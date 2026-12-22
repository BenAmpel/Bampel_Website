// A study does not start taking real sign-ups without a sealing key unless its owner chose that: new self-sign-ups
// (access code alone, new email, new panel ID) are refused with not_ready; a key, the owner's override, or an existing
// real sign-up lets them through; test participants and people signing in again are never blocked.
import { core, content, S } from './compat.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as Seal from '../../netlify/lib/lab/seal.mjs';
import { handle } from '../../netlify/lib/lab/router.mjs';
import { memBlobs, memStore } from './memstore.mjs';
import assert from 'node:assert/strict';

const now = Date.UTC(2026, 10, 23, 15);
async function fresh(name) {
  const store = memStore({ latency: 0, name });
  const c = structuredClone(await content.getContent(store));
  c.enrollment.passcode = 'Demo-7'; c.enrollment.open = true; c.enrollment.domains = ['uni.edu']; c.enrollment.panel = { ...(c.enrollment.panel || {}), enabled: true };
  const r = await content.saveContent(store, c, 't', 0, now); assert(r.ok, JSON.stringify(r));
  return store;
}
const attempts = store => [
  core.login(store, { passcode: 'Demo-7' }, now),
  core.login(store, { passcode: 'Demo-7', email: 'new1@uni.edu', confirm: true }, now),
  core.login(store, { passcode: 'Demo-7', panelId: 'PANEL12345' }, now)
];

// no key, no sign-ups: all three paths refused
{
  const store = await fresh('sr-none');
  for (const r of await Promise.all(attempts(store))) { assert.equal(r.error, 'not_ready'); assert.equal(r.status, 503); assert(/not open yet/.test(r.hint)); }
  assert.equal((await core.listParticipants(store, now)).length, 0, 'nothing was created');
  // staff-made and test participants are never blocked
  const t = await core.createTestParticipant(store, 'control', now); assert(t && !t.error, JSON.stringify(t));
  const code = t.code || (t.created && t.created[0].code) || t;
  assert((await core.login(store, { code, passcode: undefined }, now)).token, 'a test participant signs in with no key');
  console.log('no key and no sign-ups: new sign-ups refused, test participants allowed');
}
// a key opens all three paths
{
  const store = await fresh('sr-key');
  await store.set('meta/seal', { publicKey: Seal.generateKeys('x').publicKey, kid: 'k', setAt: 0, setBy: 't' });
  // sealInfo only needs publicKey; use a real one
  for (const r of await Promise.all(attempts(store))) assert(r.token, JSON.stringify(r));
  console.log('with a key: sign-ups allowed');
}
// the owner's marker opens them
{
  const store = await fresh('sr-owner');
  await store.set('meta/unsealed-ok', { reason: 'owner', by: 'o', at: now });
  for (const r of await Promise.all(attempts(store))) assert(r.token, JSON.stringify(r));
  console.log('with the owner override: sign-ups allowed');
}
// an existing real sign-up and no key: allowed, and the marker is written once
{
  const store = await fresh('sr-existing');
  const { created } = await core.createParticipants(store, 1, { gapDays: 0 }, now);
  await core.consent(store, created[0].code, true, now);
  assert(await E.hasRealSignup(S(store)));
  const r = await core.login(store, { passcode: 'Demo-7' }, now); assert(r.token, JSON.stringify(r));
  const m = await store.get('meta/unsealed-ok'); assert.equal(m.reason, 'existing');
  console.log('an existing real sign-up and no key: still allowed, marker written');
}
// the owner's "Require a key again" sticks on a study that already has real sign-ups
{
  const store = await fresh('sr-revoked');
  const { created } = await core.createParticipants(store, 1, { gapDays: 0 }, now);
  await core.consent(store, created[0].code, true, now);
  assert((await core.login(store, { passcode: 'Demo-7' }, now)).token, 'let through before the owner chose');
  await store.set('meta/key-required', { by: 'o', at: now }); await store.delete('meta/unsealed-ok');   // what seal-set allowUnsealed:false writes
  assert(await E.hasRealSignup(S(store)), 'the study still has real sign-ups');
  for (const r of await Promise.all(attempts(store))) assert.equal(r.error, 'not_ready', 'refused after the owner required a key: ' + JSON.stringify(r));
  assert.equal(await store.get('meta/unsealed-ok'), null, 'the permission is not written back');
  await store.set('meta/unsealed-ok', { reason: 'owner', by: 'o', at: now }); await store.delete('meta/key-required');   // NO KEY again
  assert((await core.login(store, { passcode: 'Demo-7' }, now)).token, 'the owner can allow it again');
  console.log('"Require a key again" is not undone by earlier sign-ups');
}
// an existing participant signing in again is never blocked
{
  const store = await fresh('sr-again');
  await store.set('meta/unsealed-ok', { reason: 'owner', at: now });
  const a = await core.login(store, { passcode: 'Demo-7', email: 'a@uni.edu', confirm: true }, now); assert(a.token);
  await store.delete('meta/unsealed-ok');
  assert((await core.login(store, { passcode: 'Demo-7', email: 'a@uni.edu' }, now)).token, 'returning participant signs in');
  console.log('returning participants are not blocked');
}

// over HTTP: the owner override and the console's view of it
{
  const getStore = memBlobs(), OWNER = 'owner-key-0123456789abcdef';
  const call = async (path, { body, key } = {}) => {
    const res = await handle(new Request('https://lab.test' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-admin-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }), { getStore, env: { LAB_ADMIN_KEY: OWNER } });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };
  assert((await call('/api/lab/_lab/create', { key: OWNER, body: { id: 'sr-http', name: 'SR', template: 'ab-test' } })).json.ok);
  const A = '/api/lab/sr-http/admin/';
  let r = await call(A + 'seal', { key: OWNER });
  assert.equal(r.json.enabled, false); assert.equal(r.json.unsealedOk, false); assert.equal(r.json.live, false);
  assert.equal((await call(A + 'seal-set', { body: { allowUnsealed: true, confirm: 'NO KEY' } })).status, 403, 'needs a sign-in');
  for (const role of ['viewer', 'editor', 'manager']) {
    const k = (await call(A + 'team-add', { key: OWNER, body: { name: role, role } })).json.key;
    assert.equal((await call(A + 'seal-set', { key: k, body: { allowUnsealed: true, confirm: 'NO KEY' } })).status, 403, 'only an owner: ' + role);
  }
  assert.equal((await call(A + 'seal', { key: OWNER })).json.unsealedOk, false, 'non-owners changed nothing');
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true } });
  assert.equal(r.status, 400, 'needs the typed confirmation'); assert.equal(r.json.error, 'confirm_required');
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'no key' } }); assert.equal(r.status, 400, 'confirmation is exact');
  assert((await call(A + 'seal', { key: OWNER })).json.unsealedOk === false);
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'NO KEY' } }); assert(r.json.ok, r.text);
  assert.equal((await call(A + 'seal', { key: OWNER })).json.unsealedOk, true);
  assert((await call(A + 'activity', { key: OWNER })).text.includes('seal.unsealed_ok'), 'the choice is in the activity log');
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: false } }); assert(r.json.ok);
  assert.equal((await call(A + 'seal', { key: OWNER })).json.unsealedOk, false);
  const st = getStore({ name: 'lab-sr-http' });
  assert((await st.get('meta/key-required', { type: 'json' })), 'requiring a key again is recorded'); assert.equal(await st.get('meta/unsealed-ok', { type: 'json' }), null);
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'NO KEY' } }); assert(r.json.ok);
  assert.equal(await st.get('meta/key-required', { type: 'json' }), null, 'choosing NO KEY again clears it'); assert.equal((await call(A + 'seal', { key: OWNER })).json.unsealedOk, true);
  r = await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: false } }); assert(r.json.ok);
  // preview and self-test need no key
  r = await call(A + 'preview', { key: OWNER, body: {} }); assert(r.json.code, r.text);
  const cond = r.json.condition;
  r = (await call(A + 'self-test', { key: OWNER, body: { condition: cond } })).json;
  while (!r.done) { assert(!r.error, JSON.stringify(r)); r = (await call(A + 'self-test', { key: OWNER, body: { code: r.code } })).json; }
  assert.equal(r.failed, 0, 'the self-test passes with no key');
  console.log('owner override: needs sign-in, typed confirmation, is audited and reversible; preview and self-test work without a key');
}
