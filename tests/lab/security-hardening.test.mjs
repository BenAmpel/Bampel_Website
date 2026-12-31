// Regression tests for the 2026-11 lab hardening: study-level member changes cannot issue a sign-up link for a pending
// account that holds access elsewhere, viewers get the study content without the passcode and panel codes, roster emails
// are sealed when the study has a key, and code generation keeps its draws for an injected random source.
import { handle } from '../../netlify/lib/lab/router.mjs';
import * as E from '../../netlify/lib/lab/engine.mjs';
import * as Seal from '../../netlify/lib/lab/seal.mjs';
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';

const OWNER = 'owner-key-0123456789abcdef', NOW = 1_800_000_000_000, L = '/api/lab/_lab/';
const stores = new Map();
const getStore = ({ name }) => {
  if (!stores.has(name)) stores.set(name, memStore({ name }));
  const m = stores.get(name);
  return { get: async k => m.get(k), setJSON: async (k, v, o = {}) => { if (o.onlyIfNew || o.onlyIfMatch) return { modified: await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }) }; await m.set(k, v); return { modified: true }; },
    delete: async k => m.delete(k), list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { yield { blobs: (await m.list(prefix)).map(key => ({ key })) }; } }),
    getWithMetadata: async k => { const r = await m.getMeta(k); return r ? { data: r.data, etag: r.etag } : null; } };
};
const call = async (path, { body, key, token, ip } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (key) headers['x-admin-key'] = key; if (token) headers.authorization = 'Bearer ' + token; if (ip) headers['x-nf-client-connection-ip'] = ip;
  const res = await handle(new Request('https://bampel.test' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), { getStore, env: { LAB_ADMIN_KEY: OWNER }, now: () => NOW });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};
const ok = r => { assert(r.status >= 200 && r.status < 300, `${r.status} ${r.text}`); return r.json; };
const tokenOf = link => link.path.split('=')[1];
const PW = 'a long passphrase for tests 42';
async function account(email, name, extra) {
  const inv = ok(await call(L + 'researchers/invite', { key: OWNER, body: { email, name, ...extra } }));
  ok(await call(L + 'auth/accept', { body: { token: tokenOf(inv.link), name, password: PW, password2: PW } }));
  return ok(await call(L + 'auth/signin', { body: { email, password: PW }, ip: '10.0.0.1' })).token;
}

for (const id of ['study-a', 'study-b']) ok(await call(L + 'create', { key: OWNER, body: { id, name: id, type: 'vignettes' } }));
const ownerA = await account('oa@x.edu', 'Owner A', { studyRoles: { 'study-a': 'owner' } });

// ---------- 1. a study owner cannot get the sign-up link of a pending account that has access elsewhere ----------
{
  const inv = ok(await call(L + 'researchers/invite', { key: OWNER, body: { email: 'pending@x.edu', name: 'Pending', studyRoles: { 'study-b': 'owner' }, canCreate: true } }));
  const ms = ok(await call('/api/lab/study-a/admin/member-set', { token: ownerA, body: { email: 'pending@x.edu', role: 'viewer' } }));
  assert(!ms.link, 'no sign-up link for an account invited to another study by the lab owner');
  // the lab owner's own invitation still works and keeps the study B role
  ok(await call(L + 'auth/accept', { body: { token: tokenOf(inv.link), name: 'Pending', password: PW, password2: PW } }));
  const tok = ok(await call(L + 'auth/signin', { body: { email: 'pending@x.edu', password: PW }, ip: '10.0.0.2' })).token;
  assert.equal(ok(await call('/api/lab/study-b/admin/me', { token: tok })).role, 'owner', 'the invited owner reaches study B');

  // a brand new person invited by the study owner, only to this study, still gets a link
  const fresh = ok(await call('/api/lab/study-a/admin/member-set', { token: ownerA, body: { email: 'new@x.edu', name: 'New Person', role: 'editor' } }));
  assert(fresh.link && fresh.link.path, 'a study-only invitation gets its sign-up link');
  // and a pending account invited only to this study can be re-sent its link
  const again = ok(await call('/api/lab/study-a/admin/member-set', { token: ownerA, body: { email: 'new@x.edu', name: 'New Person', role: 'viewer' } }));
  assert(again.link && again.link.path, 'changing the role of a study-only pending account reissues the link');
}

// ---------- 2. viewers see the content without the passcode and panel codes ----------
{
  const c = ok(await call('/api/lab/study-a/admin/content', { key: OWNER }));
  c.enrollment = { ...c.enrollment, passcode: 'SECRETPASS', panel: { ...(c.enrollment.panel || {}), enabled: true, preset: 'custom', completionCode: 'DONE1234', screenOutCode: 'SCRN5678' } };
  ok(await call('/api/lab/study-a/admin/content-save', { key: OWNER, body: { content: c, baseVersion: c.version || 0 } }));
  const viewer = await account('v@x.edu', 'Viewer', { studyRoles: { 'study-a': 'viewer' } });
  const editor = await account('e@x.edu', 'Editor', { studyRoles: { 'study-a': 'editor' } });
  const vc = ok(await call('/api/lab/study-a/admin/content', { token: viewer }));
  assert(!/SECRETPASS|DONE1234|SCRN5678/.test(JSON.stringify(vc)), 'a viewer does not receive the passcode or panel codes');
  assert.equal(vc.enrollment.passcode, '', 'the passcode is blanked, not dropped');
  assert.equal(vc.enrollment.panel.enabled, true, 'the rest of the panel settings are still shown');
  for (const who of [{ token: editor }, { key: OWNER }]) {
    const ec = ok(await call('/api/lab/study-a/admin/content', who));
    assert.equal(ec.enrollment.passcode, 'SECRETPASS', 'editors and owners still see the passcode');
    assert.equal(ec.enrollment.panel.completionCode, 'DONE1234', 'editors and owners still see the completion code');
  }
}

// ---------- 3. roster emails are sealed when the study has a key ----------
{
  const { publicKey } = Seal.generateKeys('study-b');
  ok(await call('/api/lab/study-b/admin/seal-set', { key: OWNER, body: { publicKey } }));
  const r = ok(await call('/api/lab/study-b/admin/roster', { key: OWNER, body: { emails: 'student1@x.edu, student2@x.edu' } }));
  assert.equal(r.added, 2);
  const contacts = [];
  for (const m of stores.values()) for (const k of await m.list('contact/')) contacts.push(await m.get(k));
  assert.equal(contacts.length, 2, 'two contact records');
  for (const v of contacts) assert(Seal.isSealed(v.email), 'the roster email is sealed');
}

// ---------- 4. code generation: an injected random source gives the same codes as before ----------
{
  const seq = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const a = E.newCode('VC', seq(7)), b = E.newCode('VC', seq(7));
  assert.equal(a, b, 'same seed, same code');
  assert.match(E.newCode(), /^VC-/, 'the default path still makes a code');
  const many = new Set(Array.from({ length: 200 }, () => E.newCode()));
  assert(many.size > 195, 'default codes do not repeat');
}

console.log('security hardening: member links, viewer redaction, roster sealing, code generation');
