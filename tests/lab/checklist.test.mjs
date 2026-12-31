// The "Ready to launch" checklist (checklist.mjs): the pure function item by item, and the admin route
// GET /api/lab/<study>/admin/checklist (viewers and up) with the facts it gathers from the study's store
// (key choice, previews per condition, self-test per condition and content version). Also: listing a study from the
// lab console writes the reason to the study's activity log.
import assert from 'node:assert/strict';
import { launchChecklist, isReady } from '../../netlify/lib/lab/checklist.mjs';
import { defaultContent } from '../../netlify/lib/lab/content.mjs';
import { TYPES } from '../../netlify/lib/lab/types/index.mjs';
import { handle } from '../../netlify/lib/lab/router.mjs';
import { blobsFactory } from './import-helpers.mjs';

// ---------- the pure function ----------
const S = type => ({ type: TYPES[type], study: { id: 'x' } });
const base = (type = 'vignettes') => structuredClone(defaultContent(TYPES[type]));
const byId = items => Object.fromEntries(items.map(i => [i.id, i]));
const facts = { sealed: false, unsealedOk: false, keyRequired: false, conditions: ['a', 'b'], previewed: {}, selfTest: null };

{
  const items = launchChecklist(S('vignettes'), base(), facts), m = byId(items);
  for (const i of items) {
    assert.match(i.id, /^[a-z_]+$/); assert(['required', 'recommended'].includes(i.level), i.id);
    assert(typeof i.label === 'string' && i.label && typeof i.detail === 'string' && i.detail && i.fix && i.fix.tab, `${i.id} has a label, a detail and a fix`);
    assert(!/json|env|netlify|blob/i.test(i.label + ' ' + i.detail), `${i.id} uses plain words`);
    assert(!/[—;]/.test(i.label + i.detail), `${i.id} has no em dash or semicolon`);
  }
  assert.equal(m.consent_text.ok, false, 'the default consent is the template stand-in');
  assert.equal(m.irb_approved.ok, false);
  assert.equal(m.study_key.ok, false);
  assert.equal(m.placeholders.ok, true, 'the consent stand-in is the consent item\'s business, not counted twice');
  assert.equal(m.prompts_reviewed, undefined, 'only chatbot studies have AI instructions');
  assert.equal(m.panel_codes, undefined, 'no panel, no panel item');
  assert.equal(m.previewed.ok, false); assert.equal(m.self_test.ok, false); assert.equal(m.sample_size.ok, false);
  assert.equal(m.minutes.ok, true);
  assert.equal(isReady(items), false);
  assert.equal(items.filter(i => i.level === 'required').every(i => ['consent_text', 'irb_approved', 'study_key', 'placeholders'].includes(i.id)), true);
}

// Consent text: empty, each kind of template marker, and real text.
for (const [paras, ok] of [[[], false], [['  '], false], [['[Draft. Replace with the IRB-approved consent text.]'], false], [['[DRAFT placeholder: paste the text here.]'], false],
  [['[Paste the IRB-approved consent text here.]'], false], [['You are invited to take part in a study about phone calls.'], true]]) {
  const c = base(); c.consent.paragraphs = paras;
  assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).consent_text.ok, ok, JSON.stringify(paras));
}

// IRB: the existing "approved" box, with an optional protocol number shown in the detail.
{
  const c = base(); c.consent.approved = true; c.consent.irbProtocol = 'H27001';
  const i = byId(launchChecklist(S('vignettes'), c, facts)).irb_approved;
  assert.equal(i.ok, true); assert.match(i.detail, /H27001/);
  c.consent.approved = false; assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).irb_approved.ok, false);
}

// Study key: a key, or the owner's choice to go without, unless the owner turned that choice off again.
for (const [f, ok] of [[{}, false], [{ sealed: true }, true], [{ unsealedOk: true }, true], [{ unsealedOk: true, keyRequired: true }, false]]) {
  assert.equal(byId(launchChecklist(S('vignettes'), base(), { ...facts, ...f })).study_key.ok, ok, JSON.stringify(f));
}

// Placeholders: bracketed gaps in text participants read, links and stimuli left alone, and items marked placeholder: true.
{
  const c = base(); c.consent.paragraphs = ['Contact [EMAIL] or [PHONE] at [DEPARTMENT].'];
  let p = byId(launchChecklist(S('vignettes'), c, facts)).placeholders;
  assert.equal(p.ok, false); assert.match(p.detail, /3 bracketed gaps/); assert.match(p.detail, /\[EMAIL\]/); assert.deepEqual(p.fix, { tab: 'content', sub: 'consent' });
  c.consent.paragraphs = ['You will receive [$BASE], or [$PARTIAL_PAY] if you leave early.'];
  assert.match(byId(launchChecklist(S('vignettes'), c, facts)).placeholders.detail, /2 bracketed gaps/, 'an unfilled pay amount is a gap too');
  c.consent.paragraphs = ['Read [the policy](https://example.org/p) first.'];
  assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).placeholders.ok, true, 'a link is not a gap');
  c.survey.pre = [{ id: 'q1', text: 'Your [INSERT QUESTION] here', type: 'text' }];
  p = byId(launchChecklist(S('vignettes'), c, facts)).placeholders;
  assert.equal(p.ok, false); assert.equal(p.fix.sub, 'pre');
  c.survey.pre = []; c.design = { sessions: [{ items: [{ id: 'c1', placeholder: true }, { id: 'c2', placeholder: true }, { id: 'c3' }] }] };
  p = byId(launchChecklist(S('vignettes'), c, facts)).placeholders;
  assert.equal(p.ok, false); assert.match(p.detail, /2 items are marked as stand-ins/);
  c.text = { start_title: 'Welcome [STUDY NAME]' }; c.design = {};
  assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).placeholders.fix.sub, 'text');
}

// Chatbot: AI instructions reviewed.
{
  const c = base('chatbot'); assert.equal(c.chat.promptsReviewed, false);
  let i = byId(launchChecklist(S('chatbot'), c, facts)).prompts_reviewed;
  assert.equal(i.ok, false); assert.equal(i.level, 'required'); assert.deepEqual(i.fix, { tab: 'content', sub: 'design', focus: 'prompts' });
  c.chat.promptsReviewed = true; assert.equal(byId(launchChecklist(S('chatbot'), c, facts)).prompts_reviewed.ok, true);
}

// Online panel: completion and screened-out codes (or the older links, or a redirect address).
{
  const c = base(); c.enrollment.panel = { ...c.enrollment.panel, enabled: true, completionCode: '', screenOutCode: '', redirectUrl: '', completionUrl: '', screenOutUrl: '' };
  let i = byId(launchChecklist(S('vignettes'), c, facts)).panel_codes;
  assert.equal(i.ok, false); assert.equal(i.level, 'required'); assert.match(i.detail, /completion code and no screened-out code/);
  c.enrollment.panel.completionCode = 'DONE2222'; i = byId(launchChecklist(S('vignettes'), c, facts)).panel_codes;
  assert.equal(i.ok, false); assert.match(i.detail, /no screened-out code/); assert(!/DONE2222/.test(i.detail), 'a code never appears in the detail');
  c.enrollment.panel.screenOutCode = 'FULL3333'; assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).panel_codes.ok, true);
  c.enrollment.panel.completionCode = ''; c.enrollment.panel.completionUrl = 'https://panel.example/done'; c.enrollment.panel.screenOutCode = ''; c.enrollment.panel.screenOutUrl = 'https://panel.example/out';
  assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).panel_codes.ok, true, 'the older links count');
  // The returned code is asked for only where people can stop on any step.
  const back = () => byId(launchChecklist(S('vignettes'), c, facts)).panel_return_code;
  assert.equal(back(), undefined); c.design = { ...c.design, stopAnywhere: true };
  assert.equal(back().ok, false); assert.equal(back().level, 'recommended');
  c.enrollment.panel.returnCode = 'BACK4444'; assert.equal(back().ok, true); assert(!/BACK4444/.test(back().detail));
  c.enrollment.panel.enabled = false; assert.equal(byId(launchChecklist(S('vignettes'), c, facts)).panel_codes, undefined); assert.equal(back(), undefined);
}

// Previews, self-test (per condition, on this content version), sample size, minutes.
{
  const c = base(); c.version = 4;
  const run = f => byId(launchChecklist(S('vignettes'), c, { ...facts, ...f }));
  assert.equal(run({ previewed: { a: 1 } }).previewed.ok, false); assert.match(run({ previewed: { a: 1 } }).previewed.detail, /Not previewed yet: b/);
  assert.equal(run({ previewed: { a: 1, b: 2 } }).previewed.ok, true);
  assert.equal(run({ conditions: [] }).previewed, undefined, 'no conditions, nothing to preview');
  const pass = { at: 1, passed: 9, failed: 0 };
  assert.equal(run({ selfTest: { version: 4, conds: { a: pass } } }).self_test.ok, false);
  assert.equal(run({ selfTest: { version: 4, conds: { a: pass, b: { at: 1, passed: 8, failed: 1 } } } }).self_test.ok, false, 'a failed run does not count');
  assert.equal(run({ selfTest: { version: 4, conds: { a: pass, b: pass } } }).self_test.ok, true);
  const old = run({ selfTest: { version: 3, conds: { a: pass, b: pass } } }).self_test;
  assert.equal(old.ok, false); assert.match(old.detail, /saved after the last self-test/);
  for (const [q, ok] of [[{ total: null, perCondition: {} }, false], [{ total: 40, perCondition: {} }, true], [{ total: null, perCondition: { a: 20 } }, true], [{ total: 0, perCondition: {} }, false]]) {
    c.enrollment.quota = q; assert.equal(run({}).sample_size.ok, ok, JSON.stringify(q));
  }
  c.minutesPerSession = 0; assert.equal(run({}).minutes.ok, false); c.minutesPerSession = 25; assert.equal(run({}).minutes.ok, true);
}

// A study with every item done is ready.
{
  const c = base(); c.version = 2; c.consent.paragraphs = ['Real consent text.']; c.consent.approved = true; c.enrollment.quota = { total: 30, perCondition: {} };
  const items = launchChecklist(S('vignettes'), c, { sealed: true, conditions: ['a'], previewed: { a: 1 }, selfTest: { version: 2, conds: { a: { at: 1, passed: 3, failed: 0 } } } });
  assert(items.every(i => i.ok), JSON.stringify(items.filter(i => !i.ok)));
  assert.equal(isReady(items), true);
  // ready needs only the required items
  assert.equal(isReady(launchChecklist(S('vignettes'), c, { sealed: true, conditions: ['a'], previewed: {}, selfTest: null })), true);
}

// ---------- the route ----------
const getStore = blobsFactory(), OWNER = 'owner-key-0123456789abcdef', env = { LAB_ADMIN_KEY: OWNER };
const call = async (path, { body, key, method } = {}) => {
  const res = await handle(new Request('https://bampel.test' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(key ? { 'x-admin-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }), { getStore, env });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};
assert((await call('/api/lab/_lab/create', { key: OWNER, body: { id: 'check-ab', name: 'Check A/B', template: 'ab-test' } })).json.ok);
const A = '/api/lab/check-ab/admin/';
const viewer = (await call(A + 'team-add', { key: OWNER, body: { name: 'Vera', role: 'viewer' } })).json.key;
assert(viewer, 'a viewer key');

assert.equal((await call(A + 'checklist')).status, 403, 'no key, no checklist');
assert.equal((await call(A + 'checklist', { key: 'wrong-key-0123456789abcdef' })).status, 403);
let r = await call(A + 'checklist', { key: viewer });
assert.equal(r.status, 200, r.text);
assert.equal(r.json.ready, false); assert(Array.isArray(r.json.items) && r.json.items.length >= 8);
const ids = r.json.items.map(i => i.id);
for (const id of ['consent_text', 'irb_approved', 'study_key', 'placeholders', 'previewed', 'self_test', 'sample_size', 'minutes']) assert(ids.includes(id), id);
assert.equal((await call(A + 'checklist', { key: OWNER, body: {} })).status, 200, 'POST works as the other read routes do');
const get = async () => Object.fromEntries((await call(A + 'checklist', { key: viewer })).json.items.map(i => [i.id, i]));

// The key choice flips the item.
assert.equal((await get()).study_key.ok, false);
assert((await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'NO KEY' } })).json.ok);
assert.equal((await get()).study_key.ok, true);
assert((await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: false } })).json.ok);
assert.equal((await get()).study_key.ok, false, 'requiring a key again turns it back');
assert((await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'NO KEY' } })).json.ok);

// Saving consent, IRB and a target flips those items. The IRB protocol number is kept and validated.
const c = (await call(A + 'content', { key: OWNER })).json; for (const k of Object.keys(c)) if (k[0] === '_') delete c[k];
const conds = c.design.conditions.map(x => x.id);
assert(conds.length >= 2);
c.consent.paragraphs = ['You are invited to take part in a short study.']; c.consent.approved = true; c.consent.irbProtocol = 'H27001'; c.enrollment.quota = { total: 50, perCondition: {} };
const tooLong = structuredClone(c); tooLong.consent.irbProtocol = 'x'.repeat(61);
assert.equal((await call(A + 'content-save', { key: OWNER, body: { content: tooLong, baseVersion: c.version } })).status, 400, 'a protocol number over 60 characters is refused');
let saved = await call(A + 'content-save', { key: OWNER, body: { content: c, baseVersion: c.version } });
assert.equal(saved.status, 200, saved.text);
let m = await get();
assert.equal(m.consent_text.ok, true); assert.equal(m.irb_approved.ok, true); assert.match(m.irb_approved.detail, /H27001/); assert.equal(m.sample_size.ok, true);
assert.equal(m.previewed.ok, false); assert.equal(m.self_test.ok, false);
r = (await call(A + 'checklist', { key: viewer })).json; assert.equal(r.ready, true, 'every required item is done');
assert.equal((await call(A + 'content', { key: viewer })).json.consent.irbProtocol, 'H27001');

// Previews are recorded per condition (the arm the participant was given).
assert.equal((await call(A + 'preview', { key: OWNER, body: { condition: conds[0] } })).status, 200);
m = await get(); assert.equal(m.previewed.ok, false); assert.match(m.previewed.detail, new RegExp(conds[1]));
assert.equal((await call(A + 'preview', { key: OWNER, body: { condition: conds[1] } })).status, 200);
assert.equal((await get()).previewed.ok, true);
assert.equal((await call(A + 'preview', { key: viewer, body: {} })).status, 403, 'a viewer cannot preview');

// The self-test, one condition at a time, on the saved version.
const selfTest = async cond => { let x = await call(A + 'self-test', { key: OWNER, body: { condition: cond } }); while (!x.json.done) { assert(!x.json.error, x.text); x = await call(A + 'self-test', { key: OWNER, body: { code: x.json.code } }); } return x.json; };
assert.equal((await selfTest(conds[0])).failed, 0);
m = await get(); assert.equal(m.self_test.ok, false, 'one of two conditions is not enough'); assert.match(m.self_test.detail, new RegExp(conds[1]));
assert.equal((await selfTest(conds[1])).failed, 0);
assert.equal((await get()).self_test.ok, true);
// A new save starts the self-test over.
const c2 = (await call(A + 'content', { key: OWNER })).json; for (const k of Object.keys(c2)) if (k[0] === '_') delete c2[k];
assert.equal((await call(A + 'content-save', { key: OWNER, body: { content: c2, baseVersion: c2.version } })).status, 200);
m = await get(); assert.equal(m.self_test.ok, false, 'the content changed since the self-test'); assert.match(m.self_test.detail, /saved after the last self-test/);
assert.equal(m.previewed.ok, true, 'previews are not tied to a version');

// Chatbot study: the AI instructions item flips when someone ticks the box.
assert((await call('/api/lab/_lab/create', { key: OWNER, body: { id: 'check-chat', name: 'Check chat', template: 'chatbot-empathy' } })).json.ok);
const CA = '/api/lab/check-chat/admin/', cc = (await call(CA + 'content', { key: OWNER })).json; for (const k of Object.keys(cc)) if (k[0] === '_') delete cc[k];
assert.equal(cc.chat.promptsReviewed, false);
let ci = (await call(CA + 'checklist', { key: OWNER })).json.items.find(i => i.id === 'prompts_reviewed');
assert(ci && ci.ok === false && ci.level === 'required');
cc.chat.promptsReviewed = true;
assert.equal((await call(CA + 'content-save', { key: OWNER, body: { content: cc, baseVersion: cc.version } })).status, 200);
assert.equal((await call(CA + 'checklist', { key: OWNER })).json.items.find(i => i.id === 'prompts_reviewed').ok, true);

// Lab-level checklist for the console's List button: owners only.
r = await call('/api/lab/_lab/checklist?id=check-ab', { key: OWNER });
assert.equal(r.status, 200, r.text); assert(r.json.items.length);
assert.equal((await call('/api/lab/_lab/checklist?id=nope-nope', { key: OWNER })).status, 404);
assert.equal((await call('/api/lab/_lab/checklist?id=check-ab')).status, 403);

// Listing: the reason goes to the study's activity log; a plain list (no reason) still works.
assert.equal((await call('/api/lab/_lab/update', { key: OWNER, body: { id: 'check-ab', listed: true, reason: 'Pilot with the lab, IRB letter pending' } })).status, 200);
let log = (await call(A + 'activity', { key: OWNER })).json;
const entry = log.find(x => x.action === 'study.list');
assert(entry && /Pilot with the lab/.test(entry.detail) && /not done/.test(entry.detail), JSON.stringify(entry));
assert.equal((await call('/api/lab/_lab/update', { key: OWNER, body: { id: 'check-ab', listed: false } })).status, 200);
log = (await call(A + 'activity', { key: OWNER })).json;
assert(log.some(x => x.action === 'study.unlist'));
assert.equal((await call('/api/lab/_lab/update', { key: OWNER, body: { id: 'check-ab', listed: true } })).status, 200);

// Templates that ship approved text pass the consent and placeholder items (no false alarms).
for (const [id, tpl] of [['check-quiz', 'graded-quiz'], ['check-argos', 'argos-smishing']]) {
  assert((await call('/api/lab/_lab/create', { key: OWNER, body: { id, name: id, template: tpl } })).json.ok, tpl);
  const mm = Object.fromEntries((await call(`/api/lab/${id}/admin/checklist`, { key: OWNER })).json.items.map(i => [i.id, i]));
  assert.equal(mm.consent_text.ok, true, `${tpl}: consent`); assert.equal(mm.irb_approved.ok, true, `${tpl}: irb`); assert.equal(mm.placeholders.ok, true, `${tpl}: ${mm.placeholders.detail}`);
}
console.log('checklist: every item flips, the route is viewer-readable, previews and self-tests are tracked per condition and version, listing writes its reason to the log');
