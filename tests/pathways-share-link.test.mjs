// Pathway Finder share links (static/ccair/assets/pathways/pathways.js): a results link (#r=...) opened in a fresh page
// shows the same roles in the same order, a link that cannot be read falls back to the start screen with a short note
// and leaves the address, and opening a link counts no quiz_started or quiz_finished event.
// Run after `npm run build:ccair` (it reads the generated hub page): node --test tests/pathways-share-link.test.mjs
// jsdom, no network. Reduced motion is switched on so the quiz moves between questions without waiting on animations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

// The page's own <script> tags never run: runScripts 'outside-only' runs only the window.eval below, and jsdom loads no
// external resources by default.
const HUB = readFileSync(new URL('../static/ccair/pathways/index.html', import.meta.url), 'utf8');
const SCRIPT = ['pathways-motion.js', 'pathways.js'].map((f) => readFileSync(new URL(`../static/ccair/assets/pathways/${f}`, import.meta.url), 'utf8')).join('\n');
const BASE = 'https://bampel.test/ccair/pathways/';
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function open(url, navType) {
  const dom = new JSDOM(HUB, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.matchMedia = (q) => ({ matches: /reduce/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.scrollIntoView = function () {};
  w.events = [];
  if (navType) w.performance.getEntriesByType = (k) => (k === 'navigation' ? [{ type: navType }] : []);
  w.gtag = (kind, name) => { if (kind === 'event') w.events.push(name); };
  w.eval(SCRIPT);
  return w;
}
const q = (w, s) => w.document.querySelector(s);
const roles = (w) => Array.from(w.document.querySelectorAll('#quiz .bars li a')).map((a) => a.textContent);

async function takeQuiz(w) {
  if (q(w, '#pf-start')) q(w, '#pf-start').click(); // Start over goes straight to the first question
  for (let n = 0; n < 200 && !q(w, '#quiz .results'); n++) {
    const go = q(w, '#pf-go');
    if (go) go.click();
    else {
      const opts = w.document.querySelectorAll('#quiz .qcard [data-v]');
      opts[(n * 7) % opts.length].click(); // varied answers, so the ranking is not a tie broken by list order
    }
    await tick();
  }
  assert.ok(q(w, '#quiz .results'), 'the quiz reaches the results screen');
}

test('a results link opened in a new page shows the same roles in the same order and counts nothing', async () => {
  const w1 = open(BASE);
  await takeQuiz(w1);
  assert.deepEqual(w1.events, ['quiz_started', 'quiz_finished'], 'a real run counts one start and one finish');
  const url = w1.location.href, first = roles(w1);
  assert.match(url, /#r=v2-\d+$/);
  assert.equal(first.length, 14);

  const w2 = open(url);
  await tick(200);
  assert.ok(q(w2, '#quiz .results'), 'the link opens on the results screen');
  assert.deepEqual(roles(w2), first, 'same roles, same order');
  assert.deepEqual(Array.from(w2.document.querySelectorAll('.match h3')).map((h) => h.firstChild.textContent.trim()),
    Array.from(w1.document.querySelectorAll('.match h3')).map((h) => h.firstChild.textContent.trim()), 'same top 3');
  assert.deepEqual(w2.events, [], 'opening a results link counts no start or finish');
  assert.equal(q(w2, '.pf-msg'), null);

  // Start over from a shared link is a real run and is counted once.
  q(w2, '#pf-again').click();
  await takeQuiz(w2);
  assert.deepEqual(w2.events, ['quiz_started', 'quiz_finished']);
});

const BAD = {
  garbage: '#r=hello',
  empty: '#r=',
  truncated: '#r=v2-0120120',
  'cut inside an escape': '#r=v2-012%E2%8',
  'digit out of range': '#r=v2-3' + '0'.repeat(60),
  'old version': '#r=v1-' + '0'.repeat(61),
};
for (const [label, hash] of Object.entries(BAD)) {
  test(`a bad results link (${label}) shows the start screen and a note, and leaves the address`, async () => {
    const w = open(BASE + hash);
    await tick(200);
    assert.ok(q(w, '#pf-start'), 'start screen');
    assert.equal(q(w, '#quiz .results'), null);
    const note = q(w, '#quiz .pf-msg');
    assert.ok(note, 'note is shown');
    assert.equal(note.getAttribute('role'), 'status');
    assert.equal(note.textContent, 'That results link could not be read. Start the quiz to see your matches.');
    assert.equal(w.location.hash, '', 'the bad code is gone from the address');
    assert.equal(w.location.pathname, '/ccair/pathways/');
    assert.deepEqual(w.events, []);
    // The note belongs to the bad link only: starting the quiz removes it.
    q(w, '#pf-start').click();
    assert.equal(q(w, '.pf-msg'), null);
  });
}

test('punctuation or space left on the end of a results link by mail or chat is ignored; other junk is not', async () => {
  const w1 = open(BASE);
  await takeQuiz(w1);
  const url = w1.location.href, first = roles(w1);
  for (const tail of ['.', ')', '>', ',', ').', '"', '%20', '%0A', '%E2%80%9D']) {
    const w = open(url + tail);
    await tick(200);
    assert.deepEqual(roles(w), first, `trailing ${tail}: same results`);
    assert.equal(q(w, '.pf-msg'), null);
  }
  for (const bad of [url + '0', url.slice(0, -1) + '.', url + 'abc']) {
    const w = open(bad);
    await tick(200);
    assert.ok(q(w, '#quiz .pf-msg'), 'a code of the wrong length or with other junk still shows the note');
  }
});

// Back and Forward; jsdom moves through history a tick after the call.
const go = async (w, delta) => { w.history.go(delta); await tick(50); };

test('Back from a results link typed over the start screen returns to the start screen', async () => {
  const w1 = open(BASE);
  await takeQuiz(w1);
  const hash = w1.location.hash;
  for (const start of [BASE, BASE + '#r=junk']) {
    const w = open(start);
    await tick(200);
    w.location.hash = hash;
    await tick(50);
    assert.ok(q(w, '#quiz .results'), 'the link opens in place');
    await go(w, -1);
    assert.ok(q(w, '#pf-start'), 'Back shows the start screen again');
    assert.equal(q(w, '#quiz .results'), null);
    await go(w, 1);
    assert.ok(q(w, '#quiz .results'), 'Forward shows the results again');
  }
});

test('Forward to the results after an answer was changed leaves an address that matches the screen', async () => {
  const w = open(BASE);
  await takeQuiz(w);
  const old = w.location.hash;
  await go(w, -1);
  for (let i = 0; i < 8; i++) q(w, '#pf-back').click();
  const opts = Array.from(w.document.querySelectorAll('#quiz .qcard [data-v]'));
  opts[(opts.findIndex((b) => b.classList.contains('picked')) + 1) % opts.length].click();
  await tick(20);
  await go(w, 1);
  assert.ok(q(w, '#quiz .results'));
  assert.notEqual(w.location.hash, old, 'the address carries the changed answer');
  const again = open(w.location.href);
  await tick(200);
  assert.deepEqual(roles(again), roles(w), 'a reload or a copied address shows what is on screen');
});

test('Back from a role page and reload put focus on the results heading; a fresh link does not move it', async () => {
  const w1 = open(BASE);
  await takeQuiz(w1);
  const url = w1.location.href;
  for (const type of ['back_forward', 'reload']) {
    const w = open(url, type);
    await tick(200);
    assert.ok(q(w, '#quiz .results'), `${type}: results are back`);
    assert.equal(w.document.activeElement, q(w, '#quiz .results h2'), `${type}: focus is on the results heading`);
    assert.equal(w.document.getElementById('pf-status').textContent, '', `${type}: nothing is announced`);
  }
  const fresh = open(url, 'navigate');
  await tick(200);
  assert.equal(fresh.document.activeElement, fresh.document.body, 'a link opened fresh does not take focus');
});

// "Why it fits" for a card with no activity or pick behind it. All "Not for me", every pair "Neither" and neutral
// context leave 13 roles tied at zero, so the second and third cards are there by list order: they must not say the
// answers pointed to them. The first card was lifted by the shift-work answer and keeps that reason.
test('a role listed only because of a tie does not claim the answers pointed to it', async () => {
  const data = JSON.parse(/<script type="application\/json" id="pf-data">([\s\S]*?)<\/script>/.exec(HUB)[1]);
  const acts = data.roles.reduce((n, r) => n + r.items.length, 0);
  const at = (id, o) => data.context[id].options.findIndex(o);
  const neutral = data.context.map((c, i) => (c.id === 'soon' ? 1 : c.id === 'shifts' ? 0 : at(i, (o) => !Object.keys(o.w || {}).length)));
  const w = open(`${BASE}#r=v2-${'0'.repeat(acts)}${'2'.repeat(data.pairs.length)}${neutral.join('')}`);
  await tick(200);
  const why = Array.from(w.document.querySelectorAll('#quiz .match .why')).map((e) => e.textContent);
  assert.equal(why.length, 3);
  assert.match(why[0], /pointed here more than to other roles/);
  for (const t of why.slice(1)) {
    assert.doesNotMatch(t, /pointed here/);
    assert.match(t, /did not single out this role/);
  }
});

// Tied roles share a place, the cards say so, and a role tied with the third card is not dropped without a word.
test('tied roles are shown as ties', async () => {
  const data = JSON.parse(/<script type="application\/json" id="pf-data">([\s\S]*?)<\/script>/.exec(HUB)[1]);
  const slugs = data.roles.map((r) => r.slug);
  // "Yes" to every activity of the named roles, everything else "Not for me", every pair "Neither", neutral context
  // (the shift question has no neutral answer, so roles it lifts are not used here).
  const link = (yes) => {
    const a = data.roles.map((r) => (yes.includes(r.slug) ? '2' : '0').repeat(r.items.length)).join('');
    const c = data.context.map((x) => (x.id === 'soon' ? 1 : x.id === 'shifts' ? 0 : x.options.findIndex((o) => !Object.keys(o.w || {}).length)));
    return `${BASE}#r=v2-${a}${'2'.repeat(data.pairs.length)}${c.join('')}`;
  };
  const lifted = Object.keys(data.context.find((x) => x.id === 'shifts').options[0].w || {});
  const free = slugs.filter((s) => !lifted.includes(s));
  const name = (s) => data.roles.find((r) => r.slug === s).name;
  const text = (w, s) => Array.from(w.document.querySelectorAll(`#quiz ${s}`)).map((e) => e.textContent);
  const show = async (yes) => { const w = open(link(yes)); await tick(200); return w; };

  let w = await show(free.slice(0, 2));
  assert.deepEqual(text(w, '.rank'), ['01', '01', '03']);
  assert.deepEqual(text(w, '.tie').slice(0, 2), [`Tied for first with ${name(free[1])}`, `Tied for first with ${name(free[0])}`]);
  assert.match(text(w, '.note').join('|'), /Your top two are tied/);

  w = await show(free.slice(0, 5));
  assert.deepEqual(text(w, '.rank'), ['01', '01', '01']);
  assert.equal(text(w, '.tie')[0], 'Tied for first with 4 other roles');
  assert.match(text(w, '.note').join('|'), /Your top three are tied\. Read all three guides/);
  const more = Array.from(w.document.querySelectorAll('#quiz .note a')).map((a) => a.getAttribute('href'));
  assert.deepEqual(more, free.slice(3, 5).map((s) => `${s}/`), 'the tied roles without a card are named');

  w = await show([]);
  assert.match(text(w, '.note').join('|'), /more roles have the same score/);

  // An ordinary result with no tie among all roles says nothing about ties.
  const w2 = open(`${BASE}#r=v2-1221100022010102201122202220202220201111001020000102021022141`);
  await tick(200);
  assert.deepEqual(text(w2, '.rank'), ['01', '02', '03']);
  assert.equal(text(w2, '.tie').length, 0);
  assert.doesNotMatch(q(w2, '#quiz').textContent, /tied/i);
});

// Paper. jsdom does not lay out or apply @media print, so these read the print rules out of pathways.css and run their
// selectors against the results page.
const CSS_TEXT = readFileSync(new URL('../static/ccair/assets/pathways/pathways.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const PRINT_RULES = Array.from(CSS_TEXT.split('@media print {').slice(1).join('\n').matchAll(/^ *([^{}@\n][^{}\n]*?) *\{([^{}]*)\}/gm), (m) => ({ selector: m[1], body: m[2] }));
const rulesWith = (test) => PRINT_RULES.filter((r) => test(r.body));
// The hub without pathways-motion.js (blocked, or it threw), so <html> never gets the .js class.
async function resultsWithoutMotion(hash) {
  const dom = new JSDOM(HUB, { url: BASE + hash, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.matchMedia = (media) => ({ matches: /reduce/.test(media), media, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.scrollIntoView = function () {};
  w.eval(readFileSync(new URL('../static/ccair/assets/pathways/pathways.js', import.meta.url), 'utf8'));
  await tick(200);
  return w;
}
// Six roles tie with the third card, so two have a card and five more are only counted in a note.
const MANY_TIED = '#r=v2-1112211121121211112111111111111121112211122222222222222212041';

test('print: finished results are not followed by the role list, even when pathways-motion.js never ran', async () => {
  const hides = rulesWith((b) => /display:\s*none/.test(b)).map((r) => r.selector).filter((s) => /#roles$/.test(s) && s.startsWith('html:has('));
  const w = await resultsWithoutMotion(MANY_TIED);
  assert.ok(q(w, '#quiz .results'));
  assert.ok(!w.document.documentElement.classList.contains('js'));
  assert.ok(hides.some((s) => q(w, s)), 'a print rule hides #roles once there are results');
  const start = await resultsWithoutMotion('');
  assert.ok(!hides.some((s) => q(start, s)), 'before the quiz is finished the rule does not apply');
});

test('print: the note about many tied roles names them, instead of pointing at the ranking that is not printed', async () => {
  const w = await resultsWithoutMotion(MANY_TIED);
  const note = Array.from(w.document.querySelectorAll('#quiz .note')).find((n) => /more roles have the same score/.test(n.textContent));
  assert.ok(note);
  assert.match(note.querySelector('.no-print').textContent, /Open the full ranking below/);
  const count = Number(/(\d+) more roles have/.exec(note.textContent)[1]);
  assert.equal(note.querySelectorAll('.print-only a').length, count);
  assert.ok(rulesWith((b) => /display:\s*inline/.test(b)).some((r) => r.selector === 'span.print-only'), 'the names stay in the sentence');
});

test('print: every link on the results gets an address that can be typed from paper', async () => {
  const w = await resultsWithoutMotion(MANY_TIED);
  const added = rulesWith((b) => /content:[^;]*attr\(href\)/.test(b));
  const address = (a) => {
    const rule = added.find((r) => r.selector.split(',').some((s) => s.trim().endsWith('::after') && a.matches(s.trim().replace(/::after$/, ''))));
    if (!rule) return null;
    return (/content:\s*' \((.*?)' attr\(href\)/.exec(rule.body)?.[1] || '') + a.getAttribute('href');
  };
  const links = Array.from(w.document.querySelectorAll('#quiz .match a, #quiz .note a'));
  assert.ok(links.length >= 9);
  assert.ok(rulesWith((b) => /display:\s*inline\s*;/.test(b)).some((r) => r.selector === '.match .facts dd a'), 'the comma stays after the address');
  for (const a of links) assert.match(String(address(a)), /^https?:\/\//, a.textContent);
});

test('print: the quiz box does not clip the results to rounded corners', () => {
  const quiz = PRINT_RULES.find((r) => r.selector === '.quiz');
  assert.match(quiz.body, /border-radius:\s*0/);
  assert.match(quiz.body, /overflow:\s*visible/);
});
