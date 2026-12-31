// Limits on repeated wrong entries: participant codes, study access codes and owner keys are counted per address (failures
// only, hashed address), a seal key replacement asks for a typed confirmation and is logged at lab level, and recognizer and
// voice service addresses must be https (local addresses excepted).
import { handle } from '../../netlify/lib/lab/router.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import { asrConfigured } from '../../netlify/lib/lab/asr.mjs';
import { ttsConfigured } from '../../netlify/lib/lab/tts.mjs';
import * as Seal from '../../netlify/lib/lab/seal.mjs';
import { core, content } from './compat.mjs';
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';
import { allowUnsealed } from './seal-helpers.mjs';
import { recordFailure, failureCount, failureTime } from '../../netlify/lib/lab/limits.mjs';

const OWNER = 'owner-key-0123456789abcdef', NOW = 1_800_000_000_000, L = '/api/lab/_lab/', P = '/api/lab/lim-a/';
const stores = new Map();
const getStore = ({ name }) => {
  if (!stores.has(name)) stores.set(name, memStore({ name }));
  const m = stores.get(name);
  return { get: async k => m.get(k), setJSON: async (k, v, o = {}) => { if (o.onlyIfNew || o.onlyIfMatch) return { modified: await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }) }; await m.set(k, v); return { modified: true }; },
    delete: async k => m.delete(k), list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { yield { blobs: (await m.list(prefix)).map(key => ({ key })) }; } }),
    getWithMetadata: async k => { const r = await m.getMeta(k); return r ? { data: r.data, etag: r.etag } : null; } };
};
let clock = NOW;
const call = async (path, { body, key, ip } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (key !== undefined) headers['x-admin-key'] = key; if (ip) headers['x-nf-client-connection-ip'] = ip;
  const res = await handle(new Request('https://bampel.test' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), { getStore, env: { LAB_ADMIN_KEY: OWNER }, now: () => clock });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};
const regKeys = async prefix => (await getStore({ name: 'lab-registry' }).list({ prefix })[Symbol.asyncIterator]().next()).value.blobs.map(b => b.key);

assert.equal((await call(L + 'create', { key: OWNER, body: { id: 'lim-a', name: 'Limits', type: 'vignettes' } })).status, 200);

// ---------- 1. wrong participant codes: counted per address, failures only ----------
{
  const login = (code, ip) => call(P + 'login', { body: { code }, ip });
  const made = await call(P + 'admin/create', { key: OWNER, body: { count: 1 } });
  assert.equal(made.status, 200, made.text);
  const good = (made.json.codes || made.json.created.map(c => c.code))[0];
  for (let i = 0; i < E.CODE_FAIL_LIMIT; i++) assert.equal((await login('ZZZZ-' + i, '10.1.1.1')).json.error, 'invalid_code');
  const r = await login('ZZZZ-x', '10.1.1.1'); assert.equal(r.status, 429); assert.equal(r.json.error, 'too_many_tries');
  assert.equal((await login(good, '10.1.1.1')).status, 429, 'that address waits out the window');
  assert((await login(good, '10.1.1.2')).json.token, 'another address is not affected');
  // correct sign-ins are never counted: a shared address signing in many times stays open
  for (let i = 0; i < E.CODE_FAIL_LIMIT + 5; i++) assert((await login(good, '10.1.1.3')).json.token);
  clock += E.CODE_WINDOW_MS + 1000;
  assert((await login(good, '10.1.1.1')).json.token, 'the window passed');
}

// ---------- 2. access code guesses: per address, an empty one is not counted ----------
{
  const store = memStore({ latency: 0, name: 'lim-passcode' });
  await allowUnsealed(store);   // access-code sign-ups on a study that runs without a sealing key
  const c = structuredClone(await content.getContent(store)); c.enrollment.passcode = 'Demo-7';
  await content.saveContent(store, c, 't', 0, NOW);
  for (let i = 0; i < E.PASSCODE_FAIL_LIMIT; i++) assert.equal((await core.login(store, { passcode: 'g' + i }, NOW + i, { ip: '10.2.2.2' })).error, 'passcode');
  assert.equal((await core.login(store, { passcode: 'demo-7' }, NOW + 100, { ip: '10.2.2.2' })).error, 'too_many_tries', 'this address waits');
  assert((await core.login(store, { passcode: 'demo-7' }, NOW + 100, { ip: '10.2.2.9' })).token, 'other addresses still sign in');
  assert((await core.login(store, { passcode: 'demo-7' }, NOW + 100)).token, 'so does a request without an address header');
  const keys = await store.list('passcode-try/');
  assert(keys.length >= E.PASSCODE_FAIL_LIMIT && keys.every(k => /^passcode-try\/[0-9a-f]{32}\/\d+-/.test(k) && !k.includes('10.2.2')), 'keys hold a hash, not the address');
  for (let i = 0; i < 40; i++) await core.login(store, { passcode: '' }, NOW + 200, { ip: '10.2.2.7' });
  assert((await core.login(store, { passcode: 'demo-7' }, NOW + 201, { ip: '10.2.2.7' })).token, 'an empty password is not counted');
}

// ---------- 3. wrong owner keys: per address, never counted without a key header ----------
{
  const wrong = ip => call(L + 'types', { key: 'not-the-key-0123456789', ip });
  for (let i = 0; i < 20; i++) assert.equal((await wrong('10.3.3.3')).status, 403);
  assert.equal((await wrong('10.3.3.3')).status, 429);
  assert.equal((await call(L + 'types', { key: OWNER, ip: '10.3.3.3' })).status, 429, 'that address waits');
  assert.equal((await call(L + 'types', { key: OWNER, ip: '10.3.3.4' })).status, 200, 'the right key works from another address');
  assert.equal((await call(P + 'admin/me', { key: OWNER, ip: '10.3.3.4' })).status, 200);
  assert.equal((await call(P + 'admin/me', { key: 'other-key-xxxxxxxxxxxxxxxx', ip: '10.3.3.3' })).status, 429, 'study routes too');
  for (let i = 0; i < 40; i++) await call(L + 'types', { ip: '10.3.3.5' });
  assert.equal((await call(L + 'types', { key: OWNER, ip: '10.3.3.5' })).status, 200, 'requests without a key are not counted');
  const k = await regKeys('adminkey-try/'); assert(k.length === 20 && k.every(x => !x.includes('10.3.3')), 'hashed address, 20 recorded: ' + k.length);
  clock += 15 * 60000 + 1000;
  assert.equal((await call(L + 'types', { key: OWNER, ip: '10.3.3.3' })).status, 200, 'window passed');
}

// ---------- 4. replacing a study key needs a typed confirmation and is logged at lab level ----------
{
  const k1 = Seal.generateKeys('a'), k2 = Seal.generateKeys('b'), set = body => call(P + 'admin/seal-set', { key: OWNER, body });
  assert((await set({ publicKey: k1.publicKey })).json.ok, 'first key needs no confirmation');
  assert((await set({ publicKey: k1.publicKey })).json.ok, 'the same key again needs none');
  const r = await set({ publicKey: k2.publicKey });
  assert.equal(r.status, 409); assert.equal(r.json.error, 'replace_key'); assert(/Type REPLACE/.test(r.json.hint));
  assert.equal((await set({ publicKey: k2.publicKey, confirm: 'yes' })).status, 409);
  assert((await set({ publicKey: k2.publicKey, confirm: 'REPLACE' })).json.ok);
  assert((await set({ publicKey: null })).json.ok, 'turning sealing off keeps its own rule');
  assert((await set({ publicKey: k1.publicKey })).json.ok, 'with no key set, a new one needs no confirmation');
  const lab = (await call(L + 'activity', { key: OWNER })).json.filter(e => e.action === 'seal.set').map(e => e.detail).join('\n');
  assert(/lim-a: sealing turned on/.test(lab) && /lim-a: sealing key replaced/.test(lab) && /lim-a: sealing turned off/.test(lab), lab);
  const study = (await call(P + 'admin/activity', { key: OWNER })).json.filter(e => e.action === 'seal.set');
  assert(study.some(e => /replaced/.test(e.detail)));
}

// ---------- 5. recognizer and voice service addresses ----------
{
  const check = (name, fn) => {
    const save = process.env[name];
    try {
      for (const u of ['https://asr.example.org/inference', 'http://localhost:8080/x', 'http://127.0.0.1:9000']) { process.env[name] = u; assert(fn(), u); }
      for (const u of ['http://asr.example.org/inference', 'http://localhost.evil.test/x', 'http://127.0.0.1.evil.test', 'ftp://x.test', '', 'https://']) { process.env[name] = u; assert(!fn(), u); }
    } finally { if (save === undefined) delete process.env[name]; else process.env[name] = save; }
  };
  check('LAB_ASR_URL', asrConfigured); check('LAB_TTS_URL', ttsConfigured);
}
// Failure keys written before the per-address form (`passcode-try/${ms}-${random}`, no address part) are read and cleaned up,
// and never make a wrong entry fail.
{
  const st = memStore({ latency: 0, name: 'lim-legacy' }), W = 15 * 60e3, t = NOW;
  await st.set(`passcode-try/${t - 2 * W}-0a0b0c0d`, { at: t - 2 * W });   // expired, old form
  await st.set(`passcode-try/${t - 1000}-1a1b1c1d`, { at: t - 1000 });     // recent, old form
  assert.equal(failureTime(`passcode-try/${t}-ab`), t); assert.equal(failureTime(`passcode-try/abc/${t}-ab`), t);
  await recordFailure(st, 'passcode-try/', '203.0.113.9', t, W);   // threw a TypeError on the old keys before
  const keys = await st.list('passcode-try/');
  assert(!keys.includes(`passcode-try/${t - 2 * W}-0a0b0c0d`), 'an expired old-form key is removed');
  assert(keys.includes(`passcode-try/${t - 1000}-1a1b1c1d`), 'a recent one is kept until it expires');
  assert.equal(await failureCount(st, 'passcode-try/', '203.0.113.9', t, W), 1, 'the new failure is counted for its address');
  const bad = { ...st, list: async pre => { if (pre === 'passcode-try/') throw new Error('list failed'); return st.list(pre); } };
  await recordFailure(bad, 'passcode-try/', '203.0.113.9', t + 1, W);   // housekeeping trouble never fails the request
  assert.equal(await failureCount(st, 'passcode-try/', '203.0.113.9', t + 1, W), 2, 'and the failure is still recorded');
}
console.log('request limits: codes, access codes and owner keys per address; key replacement confirmed and logged; https services');
