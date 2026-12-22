// Made-up cases for seven of the behavior measures: hand-built edge cases first, then random ones from a fixed seed.
// Python, R and Julia computed the expected values from exactly these cases (fixtures/measures-cases-expected.json holds
// their hash), so any change here needs new values from all three. Never fill them in from the lab's own output.
// The only non-exact arithmetic (sine and cosine for curved paths) is rounded, so every machine builds the same cases.
let seed = 20261222; const u = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const int = (a, b) => a + Math.floor(u() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], p = x => u() < x, tenth = x => Math.round(x * 10) / 10;
const trials = [], surveys = [], persons = [];
const T = (id, type, more) => trials.push({ id: 't-' + id, type, ...more });
const key = (t, k = 'char', target = 'why', more) => ({ type: 'key_down', t, k, target, ...more }), inp = (t, len, inputType = 'insertText', target = 'why') => ({ type: 'input', t, target, ...(len == null ? {} : { len }), ...(inputType ? { inputType } : {}) });
const mv = (t, x, y, pt = 'mouse') => ({ type: 'move', t, x, y, pt }), dn = (t, x, y, pt = 'mouse') => ({ type: 'down', t, x, y, pt }), ans = (t, value = 'a', field = 'q1') => ({ type: 'answer', t, field, ...(value === undefined ? {} : { value }) }), ev = (type, t, more) => ({ type, t, ...more }), B = ev('item_begin', 0);
const Q = [{ id: 'q1', type: 'choice' }, { id: 'q2', type: 'scale' }, { id: 'q3', type: 'confidence' }, { id: 'q4', type: 'select' }, { id: 'why', type: 'text' }, { id: 'many', type: 'multi' }], log = (...a) => a.map(([name, value], i) => ({ atMs: 100 * i, name, value }));

// 1 changes of mind
T('ch-none', 'vignettes', { questions: Q }); T('ch-empty', 'vignettes', { questions: Q, answerLog: [] }); T('ch-textonly', 'chatbot', { questions: Q, answerLog: log(['why', 'x'], ['why', 'y'], ['many', ['a']], ['many', ['b']]) });
T('ch-same', 'vignettes', { questions: Q, answerLog: log(['q1', 'a'], ['q1', 'a'], ['q2', 80], ['q2', '80']) }); T('ch-return', 'chatbot', { questions: Q, answerLog: log(['q1', 'a'], ['q2', 1], ['q1', 'b'], ['q2', 2], ['q1', 'a'], ['q2', 3]) });
T('ch-null', 'vignettes', { questions: Q, answerLog: log(['q1', 'a'], ['q1', null], ['q1', 'a'], ['q4', 'x'], ['q4', null], ['q4', 'y']) }); T('ch-decision', 'multimodal', { questions: Q, answerLog: log(['decision', 'real'], ['decision', 'fake'], ['decision', 'real']) }); T('ch-decision-v', 'vignettes', { questions: Q, answerLog: log(['decision', 'real'], ['decision', 'fake']) });
T('ch-names', 'alert-triage', { answerLog: log(['initial_judgment', 'benign'], ['initial_judgment', 'malicious'], ['confidence', 50], ['confidence', 60], ['prejudgment', 'a'], ['prejudgment', 'b'], ['judgment_x', 1], ['judgment_x', 2]) }); T('ch-names-v', 'chatbot', { questions: Q, answerLog: log(['judgment', 'a'], ['judgment', 'b']) });
T('ch-junk', 'vignettes', { questions: Q, answerLog: [null, 5, { name: 5, value: 1 }, { name: 'q1' }, { name: 'q1', value: 'a' }, { name: 'q2', value: 0 }, { name: 'q2', value: '' }, { name: 'q2', value: 0 }] }); T('ch-smishing', 'smishing', { questions: Q, answerLog: log(['q1', 'a'], ['q1', 'b']) });
for (const [i, [a, b, tr]] of [['benign', 'benign', 'malicious'], ['benign', 'malicious', 'malicious'], ['malicious', 'benign', 'malicious'], [null, 'benign', 'benign'], ['benign', null, 'benign']].entries()) T('jc-' + i, 'alert-triage', { truth: tr, initial: a && { judgment: a }, final: b && { judgment: b } });
// 2 evidence
const P = [{ key: 'net', supports: 'malicious' }, { key: 'user', supports: 'benign' }, { key: 'geo', supports: 'neutral' }, { key: 'bare' }], op = (...a) => a.map(([panel, atMs]) => ({ panel, atMs })), E = (id, opens, ai, aiAt, truth = 'malicious', panels = P) => T('ev-' + id, 'alert-triage', { truth, panels, ai: ai && { verdict: ai }, aiShownAtMs: aiAt, opens });
E('none', [], 'benign', 500); E('missing', undefined, 'benign', 500); E('nopanels', op(['net', 1]), 'benign', 500, 'malicious', undefined); E('order', op(['user', 900], ['net', 300], ['geo', 100], ['net', 1200]), 'benign', 900); E('tie', op(['geo', 300], ['net', 300], ['user', 800], ['net', 800]), 'malicious', 800); E('tie2', op(['user', 300], ['net', 300]), 'benign', 300.5);
E('again', op(['net', 10], ['net', 20], ['net', 30.5], ['user', 40]), 'benign', 40); E('noai', op(['net', 10], ['user', 20]), null, 15); E('nullai', op(['net', 10], ['user', 20]), 'benign', null); E('nullt', op(['net', null], ['user', 20], ['ghost', 30], ['net', '5']), 'malicious', 25); E('zero', op(['net', 0], ['bare', 5]), 'benign', 0, 'benign'); E('allnull', op(['net', null]), 'benign', 9);
// 4 typing
const typed = [inp(1, 1)];
T('ty-missing', 'quiz', {}); T('ty-nothing', 'quiz', { events: [] }); T('ty-junk', 'quiz', { events: [null, 1, 'x', {}, { type: 5, t: 1 }, { type: 'item_begin', t: '5' }, { type: 'item_begin' }, { type: 'item_begin', t: -1 }] });
T('ty-edge', 'quiz', { events: [B, key(1000), inp(1001, 1), key(3000), key(4999.9), key(6999.9, 'space'), key(7000, 'char', 'why', { repeat: true }), key(7100, 'tab'), key(7200, 'char', 'btn'), key(9300, 'backspace'), key(9400, 'delete'), key(9500, 'enter')] });
T('ty-one', 'smishing', { events: [B, ...typed, key(2.5)] }); T('ty-two', 'vignettes', { events: [ev('item_begin', 5000), key(4000), inp(4001, 1), key(7000), key(12000), key(20000.5)] }); T('ty-nobegin', 'quiz', { events: [ev('scroll', 700), key(1200), inp(1201, 1)] });
T('ty-closed', 'quiz', { events: [B, key(10), inp(11, 1), key(20), inp(21, null), key(30, 'char', 'note'), inp(31, 1, 'insertText', 'note')] }); T('ty-nokind', 'quiz', { events: [B, key(10), inp(11, 1, '')] }); T('ty-begin2', 'quiz', { events: [ev('move', 5, { x: 1, y: 1, pt: 'mouse' }), ev('item_begin', 100), ev('item_begin', 900), key(1000), inp(1001, 1)] });
T('ty-back', 'quiz', { events: [B, inp(1, 1), key(9000), key(1000), key(9500), key(11500, 'char', 'why', { repeat: false })] }); T('ty-even', 'quiz', { events: [B, inp(1, 1), key(0), key(2001), key(4004), key(7004), key(12009)] });
// 5 mouse
const M = (id, ...events) => T('mo-' + id, 'vignettes', { events: [B, ...events] }), bow = [mv(100, 0, 0), mv(200, 50, 50), mv(300, 100, 0)];
M('up', mv(100, 0, 0), mv(200, 50, -50), mv(300, 100, 0), dn(400, 200, 0), ans(410)); M('down', ...bow, dn(400, 200, 0), ans(410)); M('left', mv(100, 200, 0), mv(200, 150, -50), mv(300, 100, 0), dn(400, 0, 0), ans(410)); M('vertdown', mv(100, 0, 0), mv(200, 30, 50), mv(300, -10, 80), dn(400, 0, 200), ans(410)); M('vertup', mv(100, 0, 200), mv(200, 30, 150), mv(300, -10, 80), dn(400, 0, 0), ans(410));
M('tie', mv(100, 0, 0), mv(200, 50, 40), mv(300, 100, -40), dn(400, 200, 0), ans(410)); M('tie2', mv(100, 0, 0), mv(200, 50, -40), mv(300, 100, 40), dn(400, 200, 0), ans(410)); M('halves', mv(100.5, 10.5, -10.5), mv(150.5, 2.5, 3.5), mv(200.5, 40.5, -30.5), mv(250, 80.4, 12.5), dn(300.5, 150.5, 20.5), ans(310));
M('at1000', ...bow, dn(400, 200, 0), ans(1400)); M('past1000', ...bow, dn(400, 200, 0), ans(1400.5)); M('touch', ...bow.map(e => ({ ...e, pt: 'touch' })), dn(400, 200, 0, 'touch'), ans(410)); M('mixed', ...bow, mv(350, 150, 0, 'touch'), dn(400, 200, 0), ans(410)); M('touchstart', dn(50, 0, 0, 'touch'), ...bow, dn(400, 200, 0), ans(410));
M('three', mv(100, 0, 0), mv(200, 50, 50), dn(400, 200, 0), ans(410)); M('near20', mv(100, 0, 0), mv(200, 50, 50), mv(300, 5, 0), dn(400, 20, 0), ans(410)); M('near19', mv(100, 0.1, 0), mv(200, 50, 50), mv(300, 5, 0), dn(400, 20, 0), ans(410));
M('prevclick', mv(10, 900, 900), dn(50, 300, 300), ...bow, dn(400, 200, 0), ans(410)); M('aishown', ...bow, dn(400, 200, 0), ans(410, 'x', 'ai_shown'), mv(500, 210, 40), mv(600, 260, 90), dn(700, 300, 30), ans(710, 'b')); M('onlyai', ...bow, dn(400, 200, 0), ans(410, 'x', 'ai_shown')); M('novalue', ...bow, dn(400, 200, 0), ans(410, undefined), ev('answer', 420, { field: 'why', len: 5 })); M('zerovalue', ...bow, dn(400, 200, 0), ans(410, 0)); M('noanswer', ...bow, dn(400, 200, 0), mv(500, 210, 5)); M('noclick', ...bow, ans(410)); M('answerfirst', ...bow, ans(390), dn(400, 200, 0));
M('nocoords', ...bow, { type: 'move', t: 350, pt: 'mouse' }, { type: 'down', t: 360, pt: 'mouse' }, dn(400, 200, 0), ans(410)); M('backward', mv(100, 0, 0), mv(300, 50, 50), mv(200, 75, 90), mv(299.6, 80, 95), mv(350.6, 90, 10), mv(350.8, 95, 10), mv(351, 99, 10), dn(400, 200, 0), ans(410)); M('init4', mv(100, 0, 0), mv(150, 4, 0), mv(200, 3, 3), mv(300, 100, 0), dn(400, 200, 0), ans(410));
M('flips', mv(100, 0, 0), mv(110, 2, 0), mv(120, 4, 5), mv(130, 2, 9), mv(140, 1, 9), mv(150, -5, 20), mv(160, -3, 20), mv(170, 0, 20), mv(180, 60, 25), mv(190, 57, 25), dn(400, 200, 0), ans(410));
M('long', ...Array.from({ length: 2000 }, (_, i) => mv(100 + i * 50, Math.round(400 * i / 2000 + 60 * Math.sin(i / 37)), Math.round(300 + 80 * Math.cos(i / 53)))), dn(100200, 640, 210), ans(100210));
// 6 outside help
const H = (id, ...events) => T('he-' + id, 'chatbot', { events: [B, ...events] }), away = (a, b) => [ev('hidden', a), ev('visible', b)];
H('zero', ev('scroll', 5)); H('overlap', ev('hidden', 1000), ev('window_blur', 1001), ev('visible', 4000), ev('window_focus', 4001.5)); H('nested', ev('window_blur', 100), ev('hidden', 200), ev('visible', 300), ev('hidden', 400), ev('window_focus', 500), ev('visible', 600)); H('open', ev('window_blur', 100), ev('scroll', 900.25)); H('openback', ev('scroll', 5000), ev('hidden', 4000), ev('scroll', 4500)); H('focusonly', ev('window_focus', 100), ev('visible', 200)); H('twicehidden', ev('hidden', 100), ev('hidden', 200), ev('visible', 300));
H('r10000', ...away(0, 1000), ev('paste', 11000, { len: 5, target: 'why' }), ev('paste', 11000.5, { len: 7, target: 'why' })); H('beforeaway', ev('paste', 10, { len: 5, target: 'why' }), ...away(100, 200)); H('whileaway', ...away(100, 200), ev('window_blur', 300), ev('paste', 400, { len: 9, target: 'why' })); H('pastenolen', ev('paste', 10, { target: 'why' }), ev('paste', 20), ev('paste', 30, { len: 30, target: 'pw' }), inp(31, null, 'insertFromPaste', 'pw'));
H('jump', inp(10, 1), inp(20, 21), inp(30, 41, 'insertReplacementText'), inp(40, 60), inp(50, 80), inp(60, 130, 'insertFromPaste'), inp(70, 160, 'historyUndo'), inp(80, 10, 'deleteByCut'), inp(90, 30, 'insertFromDrop'), inp(100, 29, 'deleteContentBackward')); H('draft', inp(10, 300), inp(20, 301), inp(30, 330)); H('firstdrop', inp(10, 45, 'insertFromDrop'), inp(20, 50, 'insertText', 'note'), inp(30, 100, 'insertReplacementText', 'note'));
H('nokind', inp(10, 60, ''), ev('answer', 500, { field: 'why', len: 60 })); H('nokindlate', inp(10, 60, ''), ev('answer', 1010.5, { field: 'why', len: 60 })); H('nokind1000', inp(10, 60, ''), ev('answer', 1010, { field: 'why', len: 60 })); H('nokindvalue', inp(10, 60, ''), ev('answer', 20, { field: 'q1', value: 'a' }), ev('answer', 30, { field: 'why', len: 60 })); H('nokindfar', inp(10, 60, ''), ev('scroll', 11), ev('scroll', 12), ev('scroll', 13), ev('answer', 14, { field: 'why', len: 60 })); H('nokind3', inp(10, 60, ''), ev('scroll', 11), ev('scroll', 12), ev('answer', 14, { field: 'why', len: 60 })); H('nokindbox', inp(10, 60, ''), inp(20, 61)); H('closed', inp(10, 50, 'insertFromDrop', 'pw'), inp(20, null, 'insertText', 'pw')); H('insafter', ...away(5, 9), inp(10, 1), inp(9000, 40, 'insertFromDrop'), inp(10010, 80, 'insertFromDrop'));
// 7 reading
const R = (id, reading) => T('re-' + id, 'quiz', { reading });
R('halves', [10.5, 2.5, 0.5, 3.49, 1200, 0]); R('one', [0]); R('empty', []); R('neg', [5, -1]); R('text', ['5']); R('null', [5, null]); R('nolist', 'text'); R('max', [864e5]); R('over', [864e5 + 1]); R('n200', Array(200).fill(1.5)); R('n201', Array(201).fill(1));

// ---------- random trials ----------
const TYPE = ['alert-triage', 'vignettes', 'chatbot', 'multimodal', 'smishing', 'quiz'], KEYS = ['char', 'char', 'char', 'char', 'space', 'backspace', 'delete', 'enter', 'tab', 'other'], j = () => (p(0.05) ? 0.5 : int(0, 9) / 10);
for (let n = 0; n < 400; n++) {
  const type = TYPE[n % 6], r = { id: 'r-' + n, type, questions: Q }, names = type === 'alert-triage' ? ['initial_judgment', 'initial_confidence', 'final_judgment', 'q2'] : type === 'multimodal' ? ['decision', 'q1', 'q3'] : ['q1', 'q2', 'q4', 'why'];
  if (p(0.95)) r.answerLog = Array.from({ length: int(0, 14) }, (_, i) => ({ atMs: i * 300, name: pick(names), value: p(0.08) ? null : pick(['a', 'b', 1, 2, '1']) }));
  if (type === 'alert-triage') {
    const J = ['malicious', 'benign']; r.truth = pick(J); if (p(0.7)) r.initial = { judgment: pick(J) }; if (p(0.95)) r.final = { judgment: pick(J) };
    r.panels = Array.from({ length: 6 }, (_, i) => ({ key: 'p' + i, supports: pick([...J, ...J, 'neutral']) })); r.ai = p(0.8) ? { verdict: pick(J) } : null; r.aiShownAtMs = p(0.9) ? int(0, 200) * 100 : null;
    r.opens = Array.from({ length: int(0, 9) }, () => ({ panel: 'p' + int(0, 5), atMs: p(0.04) ? null : int(0, 200) * 100 }));
  }
  if (p(0.9)) {
    const L = [ev('item_begin', tenth(100 * u()))]; let t = 200 + int(0, 800), len = { why: 0, note: 0 }, seen = {};
    const step = (a, b) => (t = tenth(t + int(a, b) + j()));
    const mouse = () => {
      let x = int(-20, 900), y = int(0, 700); const pt = p(0.08) ? 'touch' : 'mouse', X = int(0, 900), Y = int(0, 700), k = int(2, 30), sway = int(-150, 150);
      if (p(0.6)) L.push(dn(step(20, 200), x, y, pt));
      for (let i = 1; i <= k; i++) { const f = i / (k + 1); step(45, 60); L.push(mv(i > 1 && i < k && p(0.03) ? tenth(t - 90) : t, Math.round((x + (X - x) * f + sway * Math.sin(3 * f) + int(-6, 6)) * 2) / 2, Math.round((y + (Y - y) * f + sway * Math.sin(2 * f) + int(-6, 6)) * 2) / 2, pt)); }
      L.push(dn(step(30, 90), X, Y, pt)); if (p(0.1)) L.push(ans(step(1, 9), 'x', 'ai_shown')); L.push(ans(step(1, p(0.06) ? 2500 : 60), pick(['a', 1, 0])));
    };
    const type_ = () => {
      const box = pick(['why', 'why', 'note', 'pw']), m = int(1, 40);
      for (let i = 0; i < m; i++) { const k = pick(KEYS); L.push(key(p(0.12) ? step(1500, 9000) : p(0.05) ? (t += 2000) : step(60, 400), k, p(0.03) ? 'btn' : box, p(0.05) ? { repeat: true } : {}));
        if (k !== 'tab' && k !== 'other') { if (box === 'pw') L.push(inp(t, null, 'insertText', 'pw')); else { const del = /back|del/.test(k); len[box] = Math.max(0, len[box] + (del ? -1 : 1)); L.push(inp(t, len[box], del ? 'deleteContentBackward' : 'insertText', box)); } } }
    };
    const help = () => { const box = pick(['why', 'note', 'pw']), g = int(15, 90), c = int(0, 3);
      if (c === 0) { L.push(ev('paste', step(50, 6000), { len: g, target: box })); if (box === 'pw') L.push(inp(t, null, 'insertFromPaste', 'pw')); else L.push(inp(t, len[box] += g, 'insertFromPaste', box)); }
      else if (box !== 'pw') L.push(inp(step(50, 12000), len[box] += g, ['', 'insertReplacementText', 'insertFromDrop', 'insertText'][c], box)); if (p(0.3)) L.push(ev('answer', step(1, 1500), { field: box, len: len[box] ?? 0 })); };
    const gone = () => { const a = p(0.5); if (a) L.push(ev('hidden', step(100, 3000))); if (!a || p(0.5)) L.push(ev('window_blur', step(0, 5))); if (p(0.92)) { const b = [ev('visible', 0), ev('window_focus', 0)]; for (const e of p(0.5) ? b : b.reverse()) L.push({ ...e, t: step(1, 8000) }); } };
    const acts = [p(0.75) ? mouse : null, p(0.7) ? type_ : null, p(0.6) ? help : null, p(0.6) ? gone : null, p(0.5) ? help : null, p(0.3) ? type_ : null, p(0.3) ? gone : null].filter(Boolean); if (p(0.4)) acts.reverse();
    acts.forEach(f => f()); if (p(0.1)) L.splice(int(0, L.length), 0, { type: 'scroll' }, null, { type: 'move', t: 'x', x: 1, y: 1 }); if (p(0.05)) L.shift(); r.events = L;
  }
  if (p(0.9)) r.reading = Array.from({ length: int(1, 25) }, () => (p(0.3) ? int(0, 9000) + 0.5 : tenth(9000 * u())));
  trials.push(r);
}
// ---------- surveys ----------
const S = (id, items, answers, more) => surveys.push({ id: 's-' + id, items, answers, ...more }), sc = (...ids) => ids.map(id => ({ id, type: 'scale' })), mx = (id, ...rows) => ({ id, type: 'matrix', rows: rows.map(x => ({ id: x })) });
S('none', sc('a', 'b'), {}, { pages: [100] }); S('one', sc('a', 'b'), { a: 3 }, { pages: [100.5, 200.5] }); S('text', sc('a', 'b', 'c'), { a: 3, b: '3', c: 4 }, { pages: [10, 11] }); S('order', sc('a', 'b', 'c', 'd'), { a: 1, b: 2, c: 1, d: 2 }, { shown: ['a', 'c', 'd', 'b'], pages: [1] }); S('partshown', sc('a', 'b', 'c', 'd'), { a: 1, b: 2, c: 1, d: 2 }, { shown: ['d', 'b'] });
S('between', [...sc('a'), { id: 'txt', type: 'text' }, { id: 'i', type: 'info' }, ...sc('b')], { a: 5, txt: 'made up', b: 5, i: 'x', ghost: 5 }, { pages: [1000] }); S('gap', sc('a', 'b', 'c'), { a: 5, b: null, c: 5 }, { pages: [7] }); S('emptytext', sc('a', 'b', 'c'), { a: 5, b: '', c: 5 }, { pages: [7] }); S('matrix', [mx('m', 'm1', 'm2', 'm3'), { id: 'cf', type: 'confidence' }, { id: 'ch', type: 'choice' }], { m1: 2, m2: 2, m3: 2, cf: 2, ch: 2 }, { pages: [10, 20, 31] }); S('multi', [{ id: 'mu', type: 'multi' }, ...sc('a', 'b')], { mu: ['x', 'y'], a: 0, b: 0 }, { pages: [100] });
S('badpages', sc('a', 'b'), { a: 1, b: 1 }, { pages: [5, -1] }); S('nopages', sc('a', 'b'), { a: 1, b: 2 }, { pages: [] }); S('halfper', sc('a', 'b'), { a: 1, b: 2 }, { pages: [3] });
for (let n = 0; n < 150; n++) { const items = [], answers = {}; for (let i = 0; i < int(2, 9); i++) { const type = pick(['scale', 'scale', 'confidence', 'matrix', 'choice', 'text', 'multi', 'info']), id = 'i' + i; if (type === 'matrix') { const rows = Array.from({ length: int(2, 7) }, (_, k) => id + '_' + k); items.push(mx(id, ...rows)); rows.forEach(x => p(0.93) && (answers[x] = pick([2, 3, 3, 3, '3', 4]))); } else { items.push({ id, type }); if (type !== 'info' && p(0.9)) answers[id] = type === 'multi' ? ['a', 'b'] : type === 'text' ? 'made up' : type === 'confidence' ? pick([3, 50]) : pick([2, 3, 3, 4, null, '']); } }
  const more = {}; if (p(0.5)) { more.shown = items.map(x => x.id).sort(() => 0); for (let i = more.shown.length - 1; i > 0; i--) { const k = int(0, i); [more.shown[i], more.shown[k]] = [more.shown[k], more.shown[i]]; } if (p(0.2)) more.shown.pop(); } if (p(0.9)) more.pages = Array.from({ length: int(1, 6) }, () => int(0, 60000) + (p(0.4) ? 0.5 : 0)); surveys.push({ id: 'sr-' + n, items, answers, ...more }); }
// ---------- participants ----------
const W = (id, items, thresholdMs) => persons.push({ id: 'w-' + id, items, ...(thresholdMs ? { thresholdMs } : {}) }), it = (durationMs, practice) => ({ ...(practice ? { practice } : {}), ...(durationMs === undefined ? {} : { durationMs }) });
W('edge', [it(3000), it(2999.9), it(3000.1), it(50, true), it(undefined), it(null), it('9000')]); W('none', [it(9000, true), it(null)]); W('empty', []); W('own', [it(499), it(500), it(501)], 500); W('zero', [it(0)]);
for (let n = 0; n < 60; n++) W('r' + n, Array.from({ length: int(1, 40) }, () => it(p(0.05) ? null : tenth(9000 * u() * u()), p(0.1))), p(0.5) ? pick([300, 1000, 1500, 5000]) : undefined);
// Rating answers stored as a list or object are not ratings.
S('obj-list', sc('a', 'b', 'c'), { a: 3, b: [3], c: 3 }, { pages: [900, 1200] }); S('obj-map', sc('a', 'b', 'c'), { a: 2, b: { x: 1 }, c: { x: 1 } }, { pages: [700] });
S('obj-break', sc('a', 'b', 'c', 'd'), { a: 5, b: { v: 5 }, c: 5, d: 4 }, { pages: [100, 100, 101] }); S('obj-row', [mx('m', 'r1', 'r2', 'r3')], { r1: '1', r2: ['1', '2'], r3: '1' }, { pages: [450] });
export const CASES = JSON.stringify({ trials, surveys, persons });
