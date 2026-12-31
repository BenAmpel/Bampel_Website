// Where a #fragment link lands: hash decoding, which closed panel opens, and following a target that late content
// moves. jsdom has no layout, so offsets and the clock are faked; the real assets/js/wowchemy-navigation.js runs against
// them. CI runs it through the import in tests/keyboard-a11y.test.mjs.
// Alone: node --test tests/hash-landing.test.mjs (reads ./public, or KEYBOARD_A11Y_SITE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { decodeHash, panelsToOpen, watchInput, followTarget, FOLLOW_CAP } from '../assets/js/hash-landing.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.KEYBOARD_A11Y_SITE || path.join(ROOT, 'public'));
const built = (file) => new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
const fragment = (html) => new JSDOM(`<body>${html}</body>`).window.document;

test('a broken hash is kept as written instead of throwing', () => {
  assert.equal(decodeHash('#%'), '#%');
  assert.equal(decodeHash('#100%25'), '#100%');
  assert.equal(decodeHash('#%E4%B8%AD'), '#中');
});

test('CV: Professional Service opens its panel; talks, media and the teaching page open none', () => {
  const cv = built('cv/index.html');
  const service = panelsToOpen(cv.getElementById('service'));
  assert.deepEqual(service.map((d) => d.querySelector('summary').textContent.trim()), ['Professional Service']);
  assert.equal(panelsToOpen(cv.getElementById('talks')).length, 0);
  assert.equal(panelsToOpen(cv.getElementById('media')).length, 0, 'several panels: the visitor chooses');
  assert.equal(panelsToOpen(built('teaching/index.html').getElementById('teaching')).length, 0);
});

test('a target in closed panels, or one that is a panel, opens them', () => {
  const d = fragment('<details id="a"><summary>A</summary><details id="b"><summary>B</summary><p id="c">x</p></details></details>');
  assert.deepEqual(panelsToOpen(d.getElementById('c')).map((x) => x.id), ['b', 'a']);
  assert.deepEqual(panelsToOpen(d.getElementById('b')).map((x) => x.id), ['b', 'a']);
});

test('a section with anything besides headings and one panel keeps it closed', () => {
  for (const extra of ['<p>Read this first.</p>', '<img src="x.png" alt="">']) {
    const d = fragment(`<section id="s"><h2>T</h2>${extra}<details><summary>T</summary>x</details></section>`);
    assert.equal(panelsToOpen(d.getElementById('s')).length, 0, extra);
  }
});

// A window with a fake clock and scroll position.
function fakeWindow() {
  const { window } = new JSDOM('<!doctype html><body></body>');
  let now = 0, ids = 0;
  const timers = new Map();
  const add = (fn, ms, every) => (timers.set(++ids, { fn, at: now + ms, every }), ids);
  const jumps = [];
  const win = {
    document: window.document,
    scrollY: 0,
    scrollTo: (to) => { jumps.push(to); win.scrollY = to.top; },
    setTimeout: (fn, ms) => add(fn, ms),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
    addEventListener: (...a) => window.addEventListener(...a),
    removeEventListener: (...a) => window.removeEventListener(...a),
    input: (type) => window.dispatchEvent(new window.Event(type)),
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, t] = due;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = until;
    },
    jumps,
    timers,
  };
  return win;
}

test('the target is followed, without animation, when late content moves it', () => {
  const win = fakeWindow();
  let top = 1317;
  win.scrollY = 1317;
  followTarget(() => top, { win });
  win.tick(500);
  assert.equal(win.jumps.length, 0, 'nothing moved, nothing done');
  top = 2336;
  win.tick(100);
  assert.deepEqual(win.jumps, [{ top: 2336, behavior: 'instant' }]);
});

test('a smooth scroll that comes to rest past the target is corrected', () => {
  const win = fakeWindow();
  followTarget(() => 500, { win });
  win.scrollY = 560;
  win.tick(200);
  assert.deepEqual(win.jumps, [{ top: 500, behavior: 'instant' }]);
});

test('once on the target, a scroll without an input event ends the following', () => {
  const win = fakeWindow();
  let top = 500;
  win.scrollY = 500;
  followTarget(() => top, { win });
  win.tick(500);
  win.scrollY = 100; // scrollbar drag
  win.tick(300);
  top = 900;
  win.tick(300);
  assert.equal(win.jumps.length, 0);
});

for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
  test(`${type} stops the following at once`, () => {
    const win = fakeWindow();
    let top = 500;
    followTarget(() => top, { win });
    win.input(type);
    top = 900;
    win.tick(1000);
    assert.equal(win.jumps.length, 0);
    assert.equal(win.timers.size, 0);
    assert.equal(win.document.documentElement.style.overflowAnchor, '');
  });
}

test('the following has a time cap', () => {
  const win = fakeWindow();
  let top = 500;
  win.scrollY = 500;
  followTarget(() => top, { win });
  win.tick(FOLLOW_CAP);
  top = 900;
  win.tick(1000);
  assert.equal(win.jumps.length, 0);
  assert.equal(win.timers.size, 0);
});

test('input is reported once', () => {
  const win = fakeWindow();
  let used = 0;
  watchInput(win, () => (used += 1));
  win.input('wheel');
  win.input('keydown');
  assert.equal(used, 1);
});

// The real navigation script on a page whose target sits below a block that has not filled in yet.
function navigation({ hash = '#service', type = 'navigate' } = {}) {
  const dom = new JSDOM(
    '<!doctype html><body><section id="service"><h2>S</h2><details><summary>S</summary>x</details></section></body>',
    { url: `https://bampel.test/cv/${hash}`, runScripts: 'outside-only' },
  );
  const { window } = dom;
  const fake = fakeWindow();
  const state = { top: 100, scrolls: [] };
  window.document.getElementById('service').getBoundingClientRect = () => ({ top: state.top - window.scrollY });
  Object.defineProperty(window.document.documentElement, 'scrollHeight', { value: 9000 });
  let y = 0;
  Object.defineProperty(window, 'scrollY', { get: () => y });
  window.scrollTo = (a, b) => { y = typeof a === 'object' ? a.top : b; state.scrolls.push(y); };
  window.performance.getEntriesByType = () => [{ type }];
  window.matchMedia = () => ({ matches: false });
  window.console.debug = () => {};
  Object.assign(window, { setTimeout: fake.setTimeout, setInterval: fake.setInterval, clearTimeout: fake.clearTimeout, clearInterval: fake.clearInterval });
  window.__landing = { decodeHash, panelsToOpen, watchInput, followTarget: (position) => followTarget(position, { win: window }) };
  const source = fs.readFileSync(path.join(ROOT, 'assets/js/wowchemy-navigation.js'), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export .*$/m, 'window.__landOnLoad = landOnLoad;');
  window.eval(`{ const {decodeHash, panelsToOpen, watchInput, followTarget} = window.__landing;\n${source}\n}`);
  return { window, state, tick: fake.tick, open: () => window.document.querySelector('details').open };
}

test('on load the panel opens, the page scrolls to the target and follows it down', () => {
  const p = navigation();
  p.window.__landOnLoad();
  assert.ok(p.open());
  assert.deepEqual(p.state.scrolls, [100]);
  p.state.top = 1100;
  p.tick(100);
  assert.deepEqual(p.state.scrolls, [100, 1100]);
});

test('a visitor who scrolled while the page loaded is not moved', () => {
  const p = navigation();
  p.window.dispatchEvent(new p.window.Event('wheel'));
  p.window.__landOnLoad();
  p.state.top = 1100;
  p.tick(1000);
  assert.deepEqual(p.state.scrolls, []);
  assert.ok(p.open());
});

test('going back keeps the single scroll on load', () => {
  const p = navigation({ type: 'back_forward' });
  p.window.__landOnLoad();
  p.state.top = 1100;
  p.tick(1000);
  assert.deepEqual(p.state.scrolls, [100]);
});

test('a hash change opens the panel; a broken hash and no hash do nothing', () => {
  const p = navigation({ hash: '' });
  p.window.__landOnLoad();
  assert.ok(!p.open());
  p.window.location.hash = '#%';
  p.window.dispatchEvent(new p.window.Event('hashchange'));
  assert.ok(!p.open());
  assert.deepEqual(p.state.scrolls, []);
  p.window.location.hash = '#service';
  p.window.dispatchEvent(new p.window.Event('hashchange'));
  assert.ok(p.open());
  assert.deepEqual(p.state.scrolls, [100]);
});
