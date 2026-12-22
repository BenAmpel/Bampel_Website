// Optional protection of stored secrets (LAB_DATA_KEY): the study pepper and researcher authenticator secrets.
// Unset key: stored and read exactly as before. Set key: stored encrypted, values unchanged, older records upgraded in place.
import assert from 'node:assert/strict';
import { core } from './compat.mjs';
import { memStore } from './memstore.mjs';
import { allowUnsealed } from './seal-helpers.mjs';
import { handle } from '../../netlify/lib/lab/router.mjs';
import * as acc from '../../netlify/lib/lab/accounts.mjs';
import * as AR from '../../netlify/lib/lab/atrest.mjs';
import { runBackup } from '../../netlify/lib/lab/backup.mjs';
// A study store that takes sign-ups without a sealing key: these tests are about the pepper, not sealing.
const studyStore = async () => { const s = memStore(); await allowUnsealed(s); return s; };

const KEY = 'k'.repeat(16) + 'Zq9'.repeat(6), KEY2 = 'other-key-'.repeat(4);
const saved = process.env.LAB_DATA_KEY;
const setKey = k => { if (k == null) delete process.env.LAB_DATA_KEY; else process.env.LAB_DATA_KEY = k; };
const T = Date.UTC(2026, 9, 5, 15), EM = 'jdoe1@student.gsu.edu';
const raw = s => JSON.stringify(s.m.get('meta/pepper')?.v);
try {
  // ---------- helpers ----------
  setKey(null);
  const w = AR.wrap(KEY, 'lab pepper v1', 'a', 'secret value');
  assert(w.startsWith('v1:') && !w.includes('secret value'));
  assert.equal(AR.unwrap(KEY, 'lab pepper v1', 'a', w), 'secret value');
  assert.notEqual(AR.wrap(KEY, 'lab pepper v1', 'a', 'x'), AR.wrap(KEY, 'lab pepper v1', 'a', 'x'), 'a fresh nonce each time');
  for (const [k, i, a] of [[KEY2, 'lab pepper v1', 'a'], [KEY, 'lab totp v1', 'a'], [KEY, 'lab pepper v1', 'b']]) assert.throws(() => AR.unwrap(k, i, a, w), /does not match/, 'wrong key, purpose or location is refused');
  const tampered = w.slice(0, -3) + (w.endsWith('AAA') ? 'BBB' : 'AAA'); assert.throws(() => AR.unwrap(KEY, 'lab pepper v1', 'a', tampered));
  assert.equal(AR.dataKey({}), ''); assert.throws(() => AR.dataKey({ LAB_DATA_KEY: 'short' }), /at least 32/);
  console.log('helpers: round trip, fresh nonce, wrong key / purpose / location / tampering refused, short key refused');

  // ---------- 1. key unset: as before ----------
  let s = await studyStore();
  setKey(null);
  const a = await core.login(s, { email: EM, confirm: true }, T);
  const rec = s.m.get('meta/pepper').v;
  assert(/^[0-9a-f]{64}$/.test(rec.value) && !rec.wrapped, 'plaintext record with value and createdAt');
  const pid = await core.verifyToken(s, a.token, T);
  const b = await core.login(s, { email: EM.toUpperCase() }, T);
  assert.equal(await core.verifyToken(s, b.token, T), pid, 'same participant ID for the same email');
  assert.deepEqual(s.m.get('meta/pepper').v, rec, 'record unchanged by later calls');
  assert.equal(await AR.getPepper(s), rec.value);
  console.log('key unset: plaintext pepper, stable IDs, token verifies, record untouched');

  // ---------- 2. key set, new study: stored wrapped ----------
  s = await studyStore(); setKey(KEY);
  const a2 = await core.login(s, { email: EM, confirm: true }, T);
  const r2 = s.m.get('meta/pepper').v;
  assert(r2.wrapped?.startsWith('v1:') && r2.value === undefined && typeof r2.createdAt === 'number');
  const pid2 = await core.verifyToken(s, a2.token, T);
  assert.equal((await AR.getPepper(s)).length, 64);
  assert(!raw(s).includes(await AR.getPepper(s)), 'no plaintext pepper in the store');
  assert.equal(await core.verifyToken(s, (await core.login(s, { email: EM }, T)).token, T), pid2);
  assert.deepEqual(s.m.get('meta/pepper').v, r2, 'a wrapped record is not rewritten on every read');
  console.log('key set: new pepper stored wrapped, IDs stable, no plaintext value');

  // ---------- 3. existing plaintext pepper, key then set: same values, upgraded ----------
  s = await studyStore(); setKey(null);
  const a3 = await core.login(s, { email: EM, confirm: true }, T), pid3 = await core.verifyToken(s, a3.token, T), plain = s.m.get('meta/pepper').v.value;
  setKey(KEY);
  assert.equal(await core.verifyToken(s, a3.token, T), pid3, 'a token issued before still verifies');
  const up = s.m.get('meta/pepper').v;
  assert(up.wrapped && !up.value, 'upgraded in place'); assert(!raw(s).includes(plain));
  assert.equal(await AR.getPepper(s), plain, 'the value is unchanged');
  const b3 = await core.login(s, { email: EM }, T); assert.equal(await core.verifyToken(s, b3.token, T), pid3, 'same participant ID after the upgrade');
  assert(!(await core.login(s, { email: 'new@student.gsu.edu' }, T)).token, 'new sign-ups still ask for confirmation');
  // concurrent first reads after the key is set: one value, wrapped once
  s = await studyStore(); setKey(null); await AR.getPepper(s, true); const plain4 = s.m.get('meta/pepper').v.value; setKey(KEY);
  const got = await Promise.all(Array.from({ length: 8 }, () => AR.getPepper(s)));
  assert(got.every(v => v === plain4)); assert.equal(await AR.getPepper(s), plain4); assert(s.m.get('meta/pepper').v.wrapped);
  console.log('plaintext pepper + key: same IDs and tokens before and after, record now wrapped, concurrent reads agree');

  // ---------- 4. wrapped pepper, key removed or wrong: fail closed ----------
  s = await studyStore(); setKey(KEY); const a5 = await core.login(s, { email: EM, confirm: true }, T);
  const before = structuredClone(s.m.get('meta/pepper').v);
  for (const k of [null, KEY2]) {
    setKey(k);
    await assert.rejects(AR.getPepper(s), e => e.code === (k ? 'data_key_wrong' : 'data_key_required'));
    await assert.rejects(AR.getPepper(s, true), AR.AtRestError, 'create never replaces an existing record');
    await assert.rejects(core.login(s, { email: 'x@student.gsu.edu', confirm: true }, T));
    assert.deepEqual(s.m.get('meta/pepper').v, before, 'record untouched, nothing invented');
  }
  setKey(KEY); assert.equal(await core.verifyToken(s, a5.token, T), await core.verifyToken(s, a5.token, T), 'key restored: tokens work again');
  assert(await core.verifyToken(s, a5.token, T));
  console.log('wrapped pepper without the right key: error, no new pepper, record untouched');

  // ---------- 5. backups carry no plaintext pepper when the key is set ----------
  s = await studyStore(); setKey(KEY); await core.login(s, { email: EM, confirm: true }, T);
  const value = await AR.getPepper(s), bk = memStore();
  await runBackup(s, bk, { now: T });
  assert(bk.m.has('m/meta/pepper')); assert(!JSON.stringify([...bk.m.values()]).includes(value), 'backup has no plaintext pepper');
  console.log('backup copy has no plaintext pepper');

  // ---------- 6. authenticator secrets ----------
  const OWNER = 'owner-key-0123456789abcdef', L = '/api/lab/_lab/';
  for (const mode of ['unset', 'set', 'upgrade']) {
    const stores = new Map(), getStore = ({ name }) => {
      if (!stores.has(name)) stores.set(name, memStore({ name })); const m = stores.get(name);
      return { get: async k => m.get(k), setJSON: async (k, v, o = {}) => { if (o.onlyIfNew || o.onlyIfMatch) return { modified: await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }) }; await m.set(k, v); return { modified: true }; },
        delete: async k => m.delete(k), list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { yield { blobs: (await m.list(prefix)).map(key => ({ key })) }; } }),
        getWithMetadata: async k => { const r = await m.getMeta(k); return r ? { data: r.data, etag: r.etag } : null; } };
    };
    let now = T;
    const call = async (path, { body, key, token } = {}) => {
      const headers = { 'content-type': 'application/json' }; if (key) headers['x-admin-key'] = key; if (token) headers.authorization = 'Bearer ' + token;
      const r = await handle(new Request('https://bampel.test' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), { getStore, env: { LAB_ADMIN_KEY: OWNER }, now: () => now });
      const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {} return { status: r.status, json, text };
    };
    const okc = r => { assert(r.status >= 200 && r.status < 300, `${r.status} ${r.text}`); return r.json; };
    setKey(mode === 'set' ? KEY : null);
    const pw = 'a long passphrase for the lab 11', id = acc.accountId('boss@x.edu');
    const inv = okc(await call(L + 'researchers/invite', { key: OWNER, body: { name: 'Dr Boss', email: 'boss@x.edu', labOwner: true } }));
    okc(await call(L + 'auth/accept', { body: { token: inv.link.path.split('=')[1], name: 'X', password: pw, password2: pw } }));
    let sess = okc(await call(L + 'auth/signin', { body: { email: 'boss@x.edu', password: pw } })).token;
    const setup = okc(await call(L + 'account/totp-setup', { token: sess, body: {} }));
    const reg = stores.get('lab-registry'), stored = () => reg.m.get(`accounts/${id}`).v;
    if (mode === 'set') { assert(stored().totpPending.wrapped && !stored().totpPending.secret); assert(!JSON.stringify(stored()).includes(setup.secret)); }
    else assert.equal(stored().totpPending.secret, setup.secret);
    now += 30000;
    okc(await call(L + 'account/totp-enable', { token: sess, body: { code: acc.totpAt(acc.base32Decode(setup.secret), now, 6) } }));
    if (mode === 'set') { assert(stored().totp.wrapped && !stored().totp.secret && stored().totp.enabledAt); assert(!JSON.stringify(stored()).includes(setup.secret), 'no plaintext authenticator secret stored'); }
    else assert.equal(stored().totp.secret, setup.secret, 'key unset: stored as before');
    if (mode === 'upgrade') setKey(KEY);
    now += 60000;
    const r1 = await call(L + 'auth/signin', { body: { email: 'boss@x.edu', password: pw } }); assert.equal(r1.json.error, 'code_required');
    const good = okc(await call(L + 'auth/signin', { body: { email: 'boss@x.edu', password: pw, code: acc.totpAt(acc.base32Decode(setup.secret), now, 6) } }));
    assert(good.token, `${mode}: sign-in with the authenticator works`);
    now += 30000;
    assert.equal((await call(L + 'auth/signin', { body: { email: 'boss@x.edu', password: pw, code: '000000' } })).status, 401, `${mode}: a wrong code is refused`);
    if (mode === 'upgrade') { assert(stored().totp.wrapped && !stored().totp.secret && stored().totp.enabledAt, 'plaintext secret re-stored wrapped after a good sign-in'); assert(!JSON.stringify(stored()).includes(setup.secret)); }
    if (mode !== 'unset') {   // encrypted secret and no key: an error, not a quiet pass
      setKey(null); now += 30000; const ce = console.error; console.error = () => {};   // the server logs the error
      const r = await call(L + 'auth/signin', { body: { email: 'boss@x.edu', password: pw, code: acc.totpAt(acc.base32Decode(setup.secret), now, 6) } });
      console.error = ce; assert.equal(r.status, 500, 'no key: sign-in does not succeed');
    }
  }
  console.log('authenticator: enable and verify with and without the key; wrapped when set; older secret upgraded after a good sign-in; no key -> error');
} finally { setKey(saved); }
