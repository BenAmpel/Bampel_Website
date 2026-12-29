// Outbound email (netlify/lib/lab/mail.mjs): settings, the two providers' request shapes, refusals, and the routes that
// send mail: researcher invitations and reset links (lab owner), study member invitations, and "Forgot your password?".
// Every message goes to a fake fetch; nothing leaves the machine.
import { handle } from '../../netlify/lib/lab/router.mjs';
import * as mail from '../../netlify/lib/lab/mail.mjs';
import assert from 'node:assert/strict';
import { memStore } from './memstore.mjs';

const OWNER = 'owner-key-0123456789abcdef';
const PW = 'correct horse battery staple';
const RESEND = { LAB_MAIL_API_KEY: 're_test_123', LAB_MAIL_FROM: 'CCAIR Behavioral Lab <lab@example.edu>' };

// ---------- settings ----------
assert.equal(mail.mailConfigured({}), false, 'no settings: off');
assert.equal(mail.mailConfigured({ LAB_MAIL_API_KEY: 'k' }), false, 'a key without a sender: off');
assert.equal(mail.mailConfigured(RESEND), true);
assert.equal(mail.mailConfigured({ ...RESEND, LAB_MAIL_PROVIDER: 'carrier-pigeon' }), false, 'unknown provider: off');
assert.equal(mail.mailConfigured({ ...RESEND, LAB_MAIL_FROM: 'a@b.c\r\nBcc: x@y.z' }), false, 'a sender with a line break is refused');
assert.equal(mail.mailConfigured({ LAB_MAIL_PROVIDER: 'console' }), true, 'console needs no key');
assert.equal(mail.siteUrl({ LAB_SITE_URL: 'https://bampel.com/' }, 'https://x.test'), 'https://bampel.com');
assert.equal(mail.siteUrl({ URL: 'https://deploy--site.netlify.app' }, 'https://x.test'), 'https://deploy--site.netlify.app');
assert.equal(mail.siteUrl({ LAB_SITE_URL: 'javascript:alert(1)' }, 'https://x.test'), 'https://x.test', 'only http(s) site addresses');

// ---------- providers ----------
function fakeFetch({ status = 200, body = { id: 'msg_1' }, fail } = {}) {
  const sent = [];
  const f = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (fail) throw Object.assign(new Error(fail), { name: fail });
    return { ok: status < 300, status, json: async () => body };
  };
  return { f, sent };
}
{
  const { f, sent } = fakeFetch();
  const r = await mail.sendMail({ ...RESEND, LAB_MAIL_REPLY_TO: 'bampel@gsu.edu' }, { to: 'pat@example.edu', subject: 'Hi', text: 'Body' }, f);
  assert.deepEqual(r, { ok: true, id: 'msg_1' });
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].headers.authorization, 'Bearer re_test_123');
  assert.deepEqual(sent[0].body, { from: RESEND.LAB_MAIL_FROM, to: ['pat@example.edu'], subject: 'Hi', text: 'Body', reply_to: 'bampel@gsu.edu' });
}
{
  const { f, sent } = fakeFetch({ body: { MessageID: 'pm-1' } });
  const r = await mail.sendMail({ ...RESEND, LAB_MAIL_PROVIDER: 'postmark' }, { to: 'pat@example.edu', subject: 'Hi', text: 'Body' }, f);
  assert.deepEqual(r, { ok: true, id: 'pm-1' });
  assert.equal(sent[0].url, 'https://api.postmarkapp.com/email');
  assert.equal(sent[0].headers['x-postmark-server-token'], 're_test_123');
  assert.equal(sent[0].body.TextBody, 'Body'); assert.equal(sent[0].body.To, 'pat@example.edu'); assert.equal(sent[0].body.MessageStream, 'outbound');
}
{
  const { f, sent } = fakeFetch();
  assert.deepEqual(await mail.sendMail({}, { to: 'pat@example.edu', subject: 'Hi', text: 'Body' }, f), { ok: false, error: 'mail_off' });
  assert.deepEqual(await mail.sendMail(RESEND, { to: 'pat@example.edu\r\nBcc: all@x.y', subject: 'Hi', text: 'B' }, f), { ok: false, error: 'bad_address' });
  assert.deepEqual(await mail.sendMail(RESEND, { to: 'not-an-address', subject: 'Hi', text: 'B' }, f), { ok: false, error: 'bad_address' });
  const r = await mail.sendMail(RESEND, { to: 'pat@example.edu', subject: 'Line\r\nBcc: x@y.z', text: 'B' }, f);
  assert.equal(r.ok, true); assert.equal(sent.at(-1).body.subject, 'Line Bcc: x@y.z', 'line breaks in a subject are flattened');
  assert.equal(sent.length, 1, 'refused messages never reach the provider');
}
assert.deepEqual(await mail.sendMail(RESEND, { to: 'pat@example.edu', subject: 'Hi', text: 'B' }, fakeFetch({ status: 422 }).f), { ok: false, error: 'provider_422' });
assert.deepEqual(await mail.sendMail(RESEND, { to: 'pat@example.edu', subject: 'Hi', text: 'B' }, fakeFetch({ fail: 'TimeoutError' }).f), { ok: false, error: 'timeout' });
assert.deepEqual(await mail.sendMail(RESEND, { to: 'pat@example.edu', subject: 'Hi', text: 'B' }, fakeFetch({ fail: 'TypeError' }).f), { ok: false, error: 'network' });
{
  const m = mail.linkMessage('invite', { name: 'Pat\r\nX', url: 'https://bampel.com/lab/signin/#invite=abc', expiresAt: Date.now() + 7 * 86400000, by: 'Ben Ampel' });
  assert.match(m.text, /Ben Ampel invited you/); assert.match(m.text, /expires in 7 days/); assert.match(m.text, /#invite=abc/);
  assert(!/\r|\n.*X\n/.test(m.text.split('\n')[0]), 'a name cannot add lines');
  assert(!/—/.test(m.text + mail.linkMessage('reset', { url: 'u', expiresAt: Date.now() + 86400000 }).text), 'no em dashes in messages');
}

// ---------- routes ----------
function harness(env, fetchOpts) {
  const stores = new Map(), { f, sent } = fakeFetch(fetchOpts);
  let now = 1_800_000_000_000;
  const getStore = ({ name }) => {
    if (!stores.has(name)) stores.set(name, memStore({ name }));
    const m = stores.get(name);
    return { get: async k => m.get(k), setJSON: async (k, v, o = {}) => { if (o.onlyIfNew || o.onlyIfMatch) return { modified: await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }) }; await m.set(k, v); return { modified: true }; },
      delete: async k => m.delete(k), list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { yield { blobs: (await m.list(prefix)).map(key => ({ key })) }; } }),
      getWithMetadata: async k => { const r = await m.getMeta(k); return r ? { data: r.data, etag: r.etag } : null; } };
  };
  const call = async (path, { body, key, token, ip = '10.0.0.1' } = {}) => {
    const headers = { 'content-type': 'application/json', 'x-nf-client-connection-ip': ip };
    if (key) headers['x-admin-key'] = key;
    if (token) headers.authorization = 'Bearer ' + token;
    const res = await handle(new Request('https://bampel.test' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }),
      { getStore, env: { LAB_ADMIN_KEY: OWNER, ...env }, now: () => now, fetch: f });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };
  return { call, sent, stores, tick: ms => { now += ms; } };
}
const L = '/api/lab/_lab/';
const ok = r => { assert(r.status >= 200 && r.status < 300, `${r.status} ${r.text}`); return r.json; };
const activity = async h => ok(await h.call(L + 'activity', { key: OWNER }));

// Without mail settings: the invitation is made and shown to copy, nothing is sent.
{
  const h = harness({});
  const r = ok(await h.call(L + 'researchers/invite', { key: OWNER, body: { name: 'Pat Lee', email: 'pat@example.edu' } }));
  assert(r.link && r.link.path.startsWith('/lab/signin/#invite='));
  assert.equal(r.emailed, false); assert.equal(h.sent.length, 0);
  assert.deepEqual(ok(await h.call(L + 'mail-status', { key: OWNER })), { configured: false });
  const f = await h.call(L + 'auth/forgot', { body: { email: 'pat@example.edu' } });
  assert.equal(f.status, 503); assert.equal(f.json.error, 'mail_off');
}

// With mail settings: invitations and reset links are emailed, with the site address from the settings.
{
  const h = harness({ ...RESEND, LAB_SITE_URL: 'https://bampel.com' });
  assert.deepEqual(ok(await h.call(L + 'mail-status', { key: OWNER })), { configured: true });
  const r = ok(await h.call(L + 'researchers/invite', { key: OWNER, body: { name: 'Pat Lee', email: 'Pat@Example.edu' } }));
  assert.equal(r.emailed, true); assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].body.to, ['pat@example.edu']);
  assert(h.sent[0].body.text.includes('https://bampel.com' + r.link.path), 'the emailed link is the issued link on the site address');
  const log = await activity(h);
  assert(log.some(e => e.action === 'mail.sent' && /invitation to pat@example.edu/.test(e.detail)));
  assert(!JSON.stringify(log).includes(r.link.path.split('=')[1]), 'the link never reaches the activity log');

  // send: false makes the link without emailing it
  const quiet = ok(await h.call(L + 'researchers/reset-link', { key: OWNER, body: { id: r.account.id, send: false } }));
  assert.equal(quiet.emailed, undefined); assert.equal(h.sent.length, 1);

  // accept the invitation, then the owner's reset link is a password reset and is emailed
  const token = r.link.path.split('=')[1];
  ok(await h.call(L + 'auth/accept', { body: { token: quiet.link.path.split('=')[1], name: 'Pat Lee', password: PW, password2: PW } }));
  const reset = ok(await h.call(L + 'researchers/reset-link', { key: OWNER, body: { id: r.account.id } }));
  assert.equal(reset.kind, 'reset'); assert.equal(reset.emailed, true);
  assert.match(h.sent.at(-1).body.subject, /Reset your CCAIR Behavioral Lab password/);
  assert.notEqual(token, reset.link.path.split('=')[1]);

  // a provider failure is reported, and the link is still returned to copy
  const h2 = harness(RESEND, { status: 500 });
  const j = ok(await h2.call(L + 'researchers/invite', { key: OWNER, body: { name: 'Sam', email: 'sam@example.edu' } }));
  assert.equal(j.emailed, false); assert.equal(j.emailError, 'provider_500'); assert(j.link.path, 'the link is still there to copy');
  assert((await activity(h2)).some(e => e.action === 'mail.failed'));
}

// "Forgot your password?": same answer for every address; a message only to an active account; limits per account and address.
{
  const h = harness(RESEND);
  const inv = ok(await h.call(L + 'researchers/invite', { key: OWNER, body: { name: 'Pat Lee', email: 'pat@example.edu', send: false } }));
  const pending = ok(await h.call(L + 'researchers/invite', { key: OWNER, body: { name: 'Kim', email: 'kim@example.edu', send: false } }));
  ok(await h.call(L + 'auth/accept', { body: { token: inv.link.path.split('=')[1], name: 'Pat Lee', password: PW, password2: PW } }));
  assert.equal(h.sent.length, 0);

  const t0 = Date.now();
  const known = ok(await h.call(L + 'auth/forgot', { body: { email: 'PAT@example.edu' } }));
  assert(Date.now() - t0 >= 1400, 'the answer is padded so its timing does not reveal accounts');
  const unknown = ok(await h.call(L + 'auth/forgot', { body: { email: 'nobody@example.edu' } }));
  const invited = ok(await h.call(L + 'auth/forgot', { body: { email: 'kim@example.edu' } }));
  const junk = ok(await h.call(L + 'auth/forgot', { body: { email: 'not an email' } }));
  assert.deepEqual(known, unknown); assert.deepEqual(known, invited); assert.deepEqual(known, junk);
  assert.equal(h.sent.length, 1, 'only the active account gets a message');
  assert.deepEqual(h.sent[0].body.to, ['pat@example.edu']);
  const link = h.sent[0].body.text.match(/#reset=([A-Za-z0-9_-]+)/)[1];
  // Kim's waiting invitation still works: a stranger cannot cancel it
  assert.equal(ok(await h.call(L + 'auth/link-info', { body: { token: pending.link.path.split('=')[1] } })).kind, 'invite');
  // the emailed link sets a new password
  ok(await h.call(L + 'auth/accept', { body: { token: link, password: PW + ' two', password2: PW + ' two' } }));
  ok(await h.call(L + 'auth/signin', { body: { email: 'pat@example.edu', password: PW + ' two' } }));

  // one message per account every 10 minutes
  ok(await h.call(L + 'auth/forgot', { body: { email: 'pat@example.edu' }, ip: '10.0.0.2' }));
  assert.equal(h.sent.length, 1, 'a second request within 10 minutes sends nothing');
  h.tick(11 * 60000);
  ok(await h.call(L + 'auth/forgot', { body: { email: 'pat@example.edu' }, ip: '10.0.0.3' }));
  assert.equal(h.sent.length, 2, 'after 10 minutes a new link can be sent');
  const log = await activity(h);
  assert(log.some(e => e.action === 'researcher.reset_self'));

  // at most 10 requests an hour from one address
  for (let i = 0; i < 10; i++) await h.call(L + 'auth/forgot', { body: { email: `x${i}@example.edu` }, ip: '10.9.9.9' });
  const limited = await h.call(L + 'auth/forgot', { body: { email: 'y@example.edu' }, ip: '10.9.9.9' });
  assert.equal(limited.status, 429);
}

// A study owner adding a new team member: the invitation is emailed.
{
  const h = harness(RESEND);
  const st = ok(await h.call(L + 'create', { key: OWNER, body: { id: 'mail-study', name: 'Mail study', template: 'survey' } }));
  void st;
  const r = ok(await h.call('/api/lab/mail-study/admin/member-set', { key: OWNER, body: { email: 'ra@example.edu', name: 'Riley', role: 'editor' } }));
  assert(r.link); assert.equal(r.emailed, true);
  assert.deepEqual(h.sent.at(-1).body.to, ['ra@example.edu']);
  assert.match(h.sent.at(-1).body.subject, /invitation/i);
}

// The study's Team tab asks whether invitations are emailed, so its help text can say so.
for (const [env, on] of [[{}, false], [RESEND, true]]) {
  const h = harness(env);
  ok(await h.call(L + 'create', { key: OWNER, body: { id: 'mail-on-study', name: 'Mail on', template: 'survey' } }));
  assert.deepEqual(ok(await h.call('/api/lab/mail-on-study/admin/mail-on', { key: OWNER })), { configured: on });
}

console.log('mail: ok');
