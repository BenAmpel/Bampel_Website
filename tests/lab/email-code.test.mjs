// Emailed sign-in codes for participants (enrollment.verifyEmail, engine.mjs login). With the setting on, an email alone
// never signs anyone in: the first request emails a 6-digit code and answers code_sent, the same answer for enrolled,
// new and refused addresses, and only the right code (once, within 15 minutes, 5 tries) gives a token.
import * as E from '../../netlify/lib/lab/engine.mjs';
import { core, content, S } from './compat.mjs';
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';
import { allowUnsealed } from './seal-helpers.mjs';

const store = memStore({ latency: 0 });
await allowUnsealed(store);
let now = Date.UTC(2026, 11, 21, 15);
const sent = [];
const mail = { configured: true, send: async m => { sent.push(m); return { ok: true }; } };
const login = (creds, o = {}) => E.login(S(store), creds, now, { ip: o.ip || '10.0.0.1', mail: o.mail === undefined ? mail : o.mail });
const codeIn = m => m.text.match(/code is (\d{6})/)[1];

// Off (the default): email sign-in works as before, with the confirm step.
assert.equal((await login({ email: 'a1@gsu.edu' })).error, 'confirm_new');
assert.equal(sent.length, 0);

// Turn it on.
const c = await content.getContent(store);
assert.deepEqual(content.validateContent({ ...c, enrollment: { ...c.enrollment, verifyEmail: 'yes' } }).filter(x => /code/.test(x)).length, 1, 'verifyEmail must be true or false');
const saved = await content.saveContent(store, { ...c, enrollment: { ...c.enrollment, verifyEmail: true } }, 'test', c.version || 0, now);
assert(!saved.error, JSON.stringify(saved));
assert.equal(content.publicContent(await content.getContent(store)).verifyEmail, true, 'the page knows to expect a code');

// Without the lab's email the study refuses rather than letting an unverified email in.
assert.equal((await login({ email: 'a1@gsu.edu' }, { mail: null })).error, 'mail_off');

// The same answer for a new address, a refused one, and junk: no hint of who may take part.
const fresh = await login({ email: 'New.Person@GSU.edu' });
const refused = await login({ email: 'someone@gmail.com' });
assert.equal(fresh.error, 'code_sent'); assert.equal(refused.error, 'code_sent');
assert.equal(fresh.status, refused.status);
assert.equal(sent.length, 1, 'a code goes only to an address that can take part');
assert.equal(sent[0].to, 'new.person@gsu.edu');
assert(!/gsu|study:|alert/i.test(sent[0].subject + sent[0].text.split('\n')[0]), 'the message names no study details');
const code1 = codeIn(sent[0]);
assert(!JSON.stringify([...store.m.entries()]).includes(code1), 'the code itself is never stored');

// A second request within a minute sends nothing new; the first code still works.
await login({ email: 'new.person@gsu.edu' });
assert.equal(sent.length, 1);

// Wrong codes are refused and counted; the right one signs in and creates the participant (no confirm step needed).
assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: '000000' === code1 ? '111111' : '000000' })).error, 'bad_email_code');
assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: 'abc' })).error, 'bad_email_code');
const ok = await login({ email: 'new.person@gsu.edu', emailCode: code1.slice(0, 3) + ' ' + code1.slice(3) });
assert(ok.token, JSON.stringify(ok));
assert.equal((await core.listParticipants(store, now)).length, 1);
// used once only
assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: code1 })).error, 'bad_email_code');
// a refused address can never get in, whatever it types
assert.equal((await login({ email: 'someone@gmail.com', emailCode: '123456' })).error, 'bad_email_code');

// Next week: the same person signs in with a new code and reaches the same record.
now += 7 * 86400000;
assert.equal((await login({ email: 'new.person@gsu.edu' })).error, 'code_sent');
const again = await login({ email: 'new.person@gsu.edu', emailCode: codeIn(sent.at(-1)) });
assert.equal(await E.verifyToken(S(store), again.token, now), await E.verifyToken(S(store), ok.token, now - 7 * 86400000));

// Expiry and the 5-try limit.
now += 3600000;
await login({ email: 'new.person@gsu.edu' });
const late = codeIn(sent.at(-1));
now += 16 * 60000;
assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: late })).error, 'email_code_expired');
now += 3600000;
await login({ email: 'new.person@gsu.edu' });
const right = codeIn(sent.at(-1));
for (let i = 0; i < 5; i++) assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: String((Number(right) + 1 + i) % 1000000).padStart(6, '0') }, { ip: '10.0.0.' + (10 + i) })).error, 'bad_email_code');
assert.equal((await login({ email: 'new.person@gsu.edu', emailCode: right }, { ip: '10.0.0.99' })).error, 'email_code_expired', 'after 5 wrong tries even the right code is refused');

// At most 5 codes an hour per address.
now += 2 * 3600000;
const before = sent.length;
for (let i = 0; i < 8; i++) { await login({ email: 'new.person@gsu.edu' }); now += 61000; }
assert.equal(sent.length - before, 5);

// Wrong codes count toward the per-address limit on wrong participant codes.
now += 2 * 3600000;
let last;
for (let i = 0; i < E.CODE_FAIL_LIMIT + 1; i++) last = await login({ email: 'new.person@gsu.edu', emailCode: '999999' }, { ip: '10.7.7.7' });
assert.equal(last.error, 'too_many_tries');

console.log('email codes: same answer for every address, one use, 15 minutes, 5 tries, 5 sends an hour');
