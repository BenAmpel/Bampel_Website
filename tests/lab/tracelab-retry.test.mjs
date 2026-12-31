// TraceLab 0.4.0 with known answers: a failed save must not change what was measured. Each block feeds the same events with
// and without a failed save in the middle, or a case whose true answer is known from the clock.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
let clock = 0;
const target = () => { const ls = {}; return { ls, addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, removeEventListener(t, f) { ls[t] = (ls[t] || []).filter(x => x !== f); } }; };
const win = Object.assign(target(), { innerWidth: 1200, innerHeight: 800, scrollY: 0, devicePixelRatio: 1, location: { search: '' }, matchMedia: () => ({ matches: true }), crypto: { getRandomValues: a => a.fill(7) } });
const doc = Object.assign(target(), { hidden: false, activeElement: null, body: { tagName: 'BODY' }, documentElement: { tagName: 'HTML' } });
win.document = doc;
const box = vm.createContext({ window: win, document: doc, navigator: { userAgent: 'x', language: 'en' }, screen: {}, Intl, performance: { now: () => clock }, URLSearchParams, Blob, setTimeout, console });
vm.runInContext(readFileSync(fileURLToPath(new URL('../../static/lab/tracelab/tracelab.js', import.meta.url)), 'utf8'), box);
const at = (t, on, type, p = {}) => { clock = t; if (type === 'focusin') doc.activeElement = p.target; if (type === 'focusout') doc.activeElement = null; for (const f of on.ls[type] || []) f({ type, target: on, ...p }); };
const part = (trace, parent) => { const e = { tagName: 'DIV', id: '', parentElement: parent || null, getAttribute: k => k === 'data-trace' ? trace : null, contains: x => { for (; x; x = x.parentElement) if (x === e) return true; return false; }, closest: s => s === '[data-trace]' ? e : null }; return e; };
const field = { tagName: 'TEXTAREA', id: 'why', getAttribute: () => null, closest: () => null };
const lab = box.window.TraceLab.create({ study: 't', mouseSampleMs: 50 }).start();
const plain = x => JSON.parse(JSON.stringify(x));
// one item from t0 to t0+dur; when fail is set, a save starts there, fails, and the item reopens 500 ms later
const item = (dur, steps, fail) => {
  const t0 = clock + 1000; let taken = null; const all = steps.map(([t, ...s]) => [t, () => at(t0 + t, ...s)]);
  if (fail != null) all.push([fail, () => { clock = t0 + fail; lab.endItem({}); taken = lab.events.splice(0); }], [fail + 500, () => { clock = t0 + fail + 500; assert(lab.reopenItem(taken)); }]);
  clock = t0; lab.events.length = 0; lab.beginItem('i' + t0);
  all.sort((a, b) => a[0] - b[0]).forEach(s => s[1]());
  clock = t0 + dur; const f = plain(lab.endItem({}).features); doc.hidden = false; doc.activeElement = null; return f;
};
const pick = f => ({ hovers: f.hovers, fields: f.fields, hiddenMs: f.hiddenMs, noInputMs: f.noInputMs, longest: f.longestNoInputMs });
const same = (dur, steps, fail, msg) => { const a = pick(item(dur, steps)), b = pick(item(dur, steps, fail)); assert.deepEqual(b, a, msg); return a; };

const outer = part('evidence'), inner = part('link', outer), away = part('answers');
const over = (el, from) => ['pointerover', { target: el, relatedTarget: from || null }], out = (el, to) => ['pointerout', { target: el, relatedTarget: to || null }];
let r = same(5000, [[1000, doc, ...over(outer)], [4000, doc, ...out(outer, away)]], 2000, 'a hover across the failed save is one hover');
assert.deepEqual(r.hovers, { evidence: { count: 1, dwellMs: 3000 } });
r = same(5000, [[1000, doc, ...over(outer)]], 2000, 'and one that never ends'); assert.deepEqual(r.hovers, { evidence: { count: 1, dwellMs: 4000 } });
r = same(9000, [[1000, doc, 'focusin', { target: field }], [6500, doc, 'focusout', { target: field }]], 3000, 'one visit to a field');
assert.deepEqual(r.fields, { '#why': { visits: 1, ms: 5500 } });
// hidden from 1,000 to 7,900, with the save failing while hidden: 6,900 ms hidden
const hide = [[1000, { ls: { x: [() => { doc.hidden = true; }] } }, 'x'], [1000, doc, 'visibilitychange'], [7900, { ls: { x: [() => { doc.hidden = false; }] } }, 'x'], [7900, doc, 'visibilitychange']];
assert.equal(same(9000, hide, 3000, 'hidden time goes on').hiddenMs, 6900);
// hidden only while the save was failing
const brief = [[3100, { ls: { x: [() => { doc.hidden = true; }] } }, 'x'], [3100, doc, 'visibilitychange'], [3400, { ls: { x: [() => { doc.hidden = false; }] } }, 'x'], [3400, doc, 'visibilitychange']];
assert.equal(same(9000, brief, 3000, 'hidden during the save counts').hiddenMs, 300);
assert.equal(same(6000, [[1000, doc, 'pointerdown', { target: away, pointerType: 'mouse' }]], 2500, 'one 5 s gap, not two').longest, 5000);
console.log('a failed save in the middle changes no hover, field, hidden or no-input time');

// leaving nested parts at once ends both; moving from the inner to the outer part ends only the inner one
r = item(8000, [[1000, doc, ...over(outer)], [1200, doc, ...over(inner, outer)], [1500, doc, ...out(inner, away)]]);
assert.deepEqual(r.hovers, { link: { count: 1, dwellMs: 300 }, evidence: { count: 1, dwellMs: 500 } });
r = item(8000, [[1000, doc, ...over(outer)], [1200, doc, ...over(inner, outer)], [1500, doc, ...out(inner, outer)], [3000, doc, ...out(outer, away)]]);
assert.deepEqual(r.hovers, { link: { count: 1, dwellMs: 300 }, evidence: { count: 1, dwellMs: 2000 } });
// a key held when the window loses focus never gets its release here: no hold time, rather than one of several seconds
r = item(9000, [[1000, doc, 'keydown', { target: field, key: 'a', code: 'KeyA' }], [1100, win, 'blur'], [6000, doc, 'keyup', { target: field, key: 'a', code: 'KeyA' }]]);
assert.equal(r.keyHoldMedianMs, null); assert.equal(r.keystrokes, 1);
// the page's own jump to the top just before the item is not the participant's scrolling
win.scrollY = 0; r = item(3000, [[16, doc, 'scroll', { target: doc }]]); assert.equal(r.scrollPx, 0); assert.equal(r.firstInteractionMs, null);
// pasting into a box marked no-capture leaves no length
r = item(3000, [[500, doc, 'paste', { target: { ...field, closest: s => s === '[data-no-capture]' ? field : null }, clipboardData: { getData: () => 'hunter22' } }]]);
assert.equal(r.pasteChars, 0); assert(!JSON.stringify(lab.events).includes('"len":8'));
console.log('nested hovers, held keys, the jump to the top, and no-capture pastes');
console.log('ALL TRACELAB RETRY TESTS PASSED');
