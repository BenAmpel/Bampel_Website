// The CCAIR data files when they stall or fail (ccair-data.jsx): each request has a time limit that covers reading the
// body, one quiet second try follows, and a file that still fails gets a "Try again" button that fetches only the failed
// files and keeps keyboard focus. Runs the built app in jsdom, with the two waits shortened.
// Run after `npm run build:ccair`: node --test tests/ccair-data-retry.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);
const WAITS = { 20000: 150, 1000: 30 }; // the app's time limit and pause, as run here

const tick = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 2000) {
  for (const end = Date.now() + ms; Date.now() < end; await tick(10)) if (check()) return;
  assert.fail(`timed out waiting for ${what}`);
}

const json = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const good = (name) => () => json(JSON.parse(read(`data/${name}.json`)));
const never = () => new Promise(() => {});
const http500 = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const badJson = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')) });
const slow = (name) => () => new Promise((r) => setTimeout(r, 100)).then(good(name));
const stalledBody = () => Promise.resolve({ ok: true, status: 200, json: never });

const windows = [];
afterEach(() => { windows.splice(0).forEach((w) => w.close()); });

// plan: data file name -> one response per request, the last one repeating. Files not named load normally.
async function boot(path, shell, plan) {
  const dom = new JSDOM(read(shell), { url: 'http://localhost' + path, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  windows.push(w);
  const calls = {}, signals = {};
  w.fetch = (url, options = {}) => {
    const name = /data\/([\w-]+)\.json/.exec(url)[1];
    const n = (calls[name] = (calls[name] || 0) + 1);
    (signals[name] = signals[name] || []).push(options.signal);
    const steps = plan[name];
    if (steps) return steps[Math.min(n, steps.length) - 1]();
    try { return good(name)(); } catch { return json({}); }
  };
  const realTimeout = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms, ...rest) => realTimeout(fn, WAITS[ms] ?? ms, ...rest);
  w.console.warn = () => {};
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {};
  for (const code of SCRIPTS) w.eval(code);
  w.eval("window.appRoot = ReactDOM.createRoot(document.getElementById('root')); appRoot.render(React.createElement(CCAIRApp))");
  const d = w.document;
  const lines = () => [...d.querySelectorAll('main .data-state')].map((e) => e.textContent).filter(Boolean);
  const button = () => d.querySelector('main .data-state button');
  return { w, d, calls, signals, lines, button };
}
const publications = (plan) => boot('/ccair/publications/', 'publications/index.html', plan);
const FAILED = 'Could not load publications. Try again';
const rows = (d) => d.querySelectorAll('main .pub-list li').length;

for (const [name, step] of Object.entries({ 'a request that never settles': never, 'a body that never arrives': stalledBody, 'a 500': http500, 'a network error': offline, 'invalid JSON': badJson })) {
  test(`${name}: two requests, then a message and a button`, async () => {
    const app = await publications({ publications: [step] });
    await until(() => app.button(), 'the button');
    assert.deepEqual(app.lines(), [FAILED]);
    assert.equal(app.button().textContent, 'Try again');
    assert.equal(app.button().type, 'button');
    assert.equal(app.d.querySelector('main .data-state').getAttribute('aria-live'), 'polite');
    await tick(400);
    assert.equal(app.calls.publications, 2);
    if (step === never || step === stalledBody) assert.ok(app.signals.publications.every((s) => s.aborted), 'timed-out requests are aborted');
  });
}

test('one short failure recovers on the second try without a message', async () => {
  const app = await publications({ publications: [offline, good('publications')] });
  await tick(10);
  assert.deepEqual(app.lines(), ['Loading publications…'], 'still loading between the tries');
  await until(() => app.calls.publications === 2 && !app.lines().length && rows(app.d) > 0, 'the list');
  assert.deepEqual(app.lines(), []);
  assert.equal(app.calls.publications, 2);
});

test('an answer that arrives after the time limit does not replace the newer one', async () => {
  let late;
  const app = await publications({ publications: [() => new Promise((r) => { late = r; }), good('publications')] });
  await until(() => app.calls.publications === 2 && !app.lines().length && rows(app.d) > 0, 'the list');
  const count = rows(app.d);
  late({ ok: true, status: 200, json: () => Promise.resolve([]) });
  await tick(100);
  assert.equal(rows(app.d), count);
});

test('"Try again" refetches only the failed file, keeps focus and loads the section', async () => {
  const app = await boot('/ccair/', 'index.html', { news: [offline, offline, slow('news')] });
  await until(() => app.button(), 'the button');
  const before = { ...app.calls };
  const line = app.button().closest('.data-state');
  app.button().focus();
  app.button().click();
  await until(() => !app.button(), 'the button to go');
  assert.equal(line.textContent, 'Loading news…');
  assert.equal(app.d.activeElement, line, 'focus moves to the line');
  await until(() => app.d.querySelector('main ul.news li'), 'the news');
  assert.equal(line.textContent, 'Loaded news.');
  assert.equal(app.d.activeElement, line, 'focus stays on the line');
  assert.deepEqual(app.calls, { ...before, news: before.news + 1 });
});

test('a second failure brings the button back with focus on it', async () => {
  const app = await publications({ publications: [offline] });
  await until(() => app.button(), 'the button');
  app.button().focus();
  app.button().click();
  await until(() => app.calls.publications === 4 && app.button(), 'the button again');
  assert.equal(app.d.activeElement, app.button());
});

test('a second failure does not pull focus back from somewhere else', async () => {
  const app = await publications({ publications: [offline] });
  await until(() => app.button(), 'the button');
  app.button().click();
  const elsewhere = app.d.querySelector('a[href]');
  elsewhere.focus();
  await until(() => app.calls.publications === 4 && app.button(), 'the button again');
  assert.equal(app.d.activeElement, elsewhere);
});

test('unmounting aborts the requests and drops the timers', async () => {
  const app = await publications({ publications: [never], people: [offline] });
  await tick(10);
  app.w.eval('appRoot.unmount()');
  const before = { ...app.calls };
  await tick(400);
  assert.deepEqual(app.calls, before, 'nothing is requested after unmount');
  assert.ok(app.signals.publications[0].aborted);
});

const ccairCss = read('assets/ccair.css');

test('the focus ring after a retry goes round the words; a section that loaded first time leaves its line empty', async () => {
  const app = await boot('/ccair/', 'index.html', { news: [offline, offline, good('news')] });
  await until(() => app.button(), 'the button');
  const line = app.button().closest('.data-state');
  app.button().click();
  await until(() => line.textContent === 'Loaded news.', 'the loaded line');
  assert.equal(line.children.length, 1);
  assert.equal(line.firstElementChild.tagName, 'SPAN');
  assert.equal(line.firstElementChild.textContent, 'Loaded news.');
  assert.ok([...app.d.querySelectorAll('main .data-state')].some((e) => e !== line && e.childNodes.length === 0), ':empty still matches');
  assert.match(ccairCss, /\.data-state:focus-visible \{ outline: none; \}/);
  assert.match(ccairCss, /\.data-state:focus-visible > span \{ outline: 3px solid/);
});

test('home stats: an invisible copy holds the room while loading and after a failure, and goes once the numbers arrive', async () => {
  const app = await boot('/ccair/', 'index.html', { courses: [offline, offline, slow('courses')] });
  const ghost = () => app.d.querySelector('.stats-slot > .stats--ghost');
  const labels = (root, sel) => [...root.querySelectorAll(sel)].map((e) => e.textContent);
  await until(ghost, 'the held room while loading');
  assert.equal(app.d.querySelector('dl.stats'), null);
  assert.equal(ghost().getAttribute('aria-hidden'), 'true');
  const held = labels(ghost(), '.stat > .stat-label');
  assert.equal(held.length, 4);
  await until(() => app.button(), 'the button');
  assert.ok(ghost(), 'held after a failure');
  app.button().click();
  await until(() => app.d.querySelector('dl.stats'), 'the numbers');
  assert.equal(ghost(), null);
  assert.deepEqual(labels(app.d.querySelector('dl.stats'), '.stat dt > span'), held);
  assert.match(ccairCss, /\.stats--ghost \{ width: 100%; visibility: hidden; \}/);
});

test('materials: the closing line arrives with the list, not before it or beside a failure', async () => {
  const app = await boot('/ccair/materials/', 'materials/index.html', { materials: [offline, offline, slow('materials')] });
  const closing = () => [...app.d.querySelectorAll('main .pub-count')].filter((e) => e.textContent.startsWith('Using CCAIR materials')).length;
  await tick(10);
  assert.equal(closing(), 0, 'while loading');
  await until(() => app.button(), 'the button');
  assert.equal(closing(), 0, 'after a failure');
  app.button().click();
  await until(() => closing() === 1, 'the closing line');
  assert.ok(app.d.querySelector('main .material'));
});
