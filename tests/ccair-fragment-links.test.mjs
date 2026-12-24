// CCAIR links with a #fragment: a click from another page, or a first load, lands on the target once it is there, and a
// saved back or forward position still wins. Runs the built app in jsdom, which has no layout, so scrolling is faked.
// Run after `npm run build:ccair`: node --test tests/ccair-fragment-links.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const focusedId = (app) => app.doc.activeElement.id || app.doc.activeElement.tagName.toLowerCase();

const windows = [];
afterEach(() => windows.splice(0).forEach((w) => w.close()));

// tops: element id -> distance from the top of the document. holdData keeps the data files back until release().
async function boot({ path = '/ccair/', tops = {}, holdData = false } = {}) {
  const dom = new JSDOM(read('index.html'), { url: 'http://localhost' + path, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, doc = w.document;
  windows.push(w);
  const app = { w, doc, y: 0, tops, errors: [] };
  let release;
  const held = holdData ? new Promise((r) => { release = r; }) : null;
  app.release = async () => { release(); await tick(150); };
  w.fetch = async (url) => { await held; return { ok: true, json: async () => JSON.parse(read(url.replace('/ccair/', ''))) }; };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.addEventListener('error', (e) => app.errors.push(e.message));
  Object.defineProperty(w, 'scrollY', { get: () => app.y });
  Object.defineProperty(doc.documentElement, 'scrollHeight', { get: () => 10000 });
  w.scrollTo = (a, b) => { app.y = typeof a === 'object' ? a.top : b; };
  w.Element.prototype.scrollIntoView = function () { app.y = app.tops[this.id] - 80; };
  w.Element.prototype.getBoundingClientRect = function () {
    const top = this.id in app.tops ? app.tops[this.id] - app.y : -100000;
    return { top, bottom: top + 20, height: 20, width: 100, left: 0, right: 100 };
  };
  for (const code of SCRIPTS) w.eval(code);
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  await tick(300);

  app.click = async (href) => { // a link outside <main>, so it survives the route change
    const a = doc.createElement('a');
    a.href = href;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    await tick();
  };
  app.go = async (delta) => {
    await new Promise((r) => { w.addEventListener('popstate', r, { once: true }); w.history.go(delta); });
    await tick();
  };
  return app;
}

test('a link with a fragment lands on the target and focuses it', async () => {
  const app = await boot({ tops: { governance: 3000 } });
  await app.click('/ccair/about/#governance');
  assert.equal(app.y, 2920);
  assert.equal(focusedId(app), 'governance');
  assert.equal(app.doc.getElementById('governance').getAttribute('tabindex'), '-1');
});

test('a first load lands on a target that appears only with the data, and follows it when it moves', async () => {
  const app = await boot({ path: '/ccair/people/#director', tops: { director: 500 }, holdData: true });
  assert.equal(app.doc.getElementById('director'), null, 'not there before the data');
  assert.equal(app.y, 0);
  await app.release();
  assert.equal(app.y, 420);
  assert.equal(focusedId(app), 'director');
  app.tops.director = 900;
  await tick();
  assert.equal(app.y, 820);
});

for (const [name, act] of [
  ['input', (app) => app.w.dispatchEvent(new app.w.Event('wheel'))],
  ['a scroll with no input event', () => {}],
]) {
  test(`${name} ends the follow`, async () => {
    const app = await boot({ path: '/ccair/about/#governance', tops: { governance: 3000 } });
    assert.equal(app.y, 2920);
    act(app);
    app.y = 40;
    await tick();
    app.tops.governance = 3500;
    await tick();
    assert.equal(app.y, 40);
  });
}

test('a nudge of a few pixels with no change in layout is put right', async () => {
  const app = await boot({ path: '/ccair/about/#governance', tops: { governance: 3000 } });
  app.y = 2907;
  await tick();
  assert.equal(app.y, 2920);
});

test('input before the target appears leaves the page where it is', async () => {
  const app = await boot({ path: '/ccair/people/#director', tops: { director: 500 }, holdData: true });
  app.w.dispatchEvent(new app.w.Event('keydown'));
  await app.release();
  assert.equal(app.y, 0);
});

test('it gives up after 5 seconds', async () => {
  const app = await boot({ path: '/ccair/people/#director', tops: { director: 500 }, holdData: true });
  const now = app.w.performance.now.bind(app.w.performance);
  app.w.performance.now = () => now() + 6000;
  await tick();
  await app.release();
  assert.equal(app.y, 0);
});

test('an unknown or malformed fragment leaves the new page at the top, on its h1', async () => {
  const app = await boot();
  for (const href of ['/ccair/about/#nothing', '/ccair/people/#%E0%A4%A', '/ccair/about/#/x']) {
    app.y = 700;
    await app.click(href);
    assert.equal(app.y, 0, href);
    assert.equal(app.doc.activeElement.tagName, 'H1', href);
  }
  assert.deepEqual(app.errors, []);
});

test('back and forward restore the position left, not the fragment', async () => {
  const app = await boot({ tops: { governance: 3000 } });
  await app.click('/ccair/about/#governance');
  app.y = 1500;
  await app.click('/ccair/people/');
  assert.equal(app.y, 0, 'no fragment: the top');
  await app.go(-1);
  assert.equal(app.y, 1500, 'back');
  app.y = 0; // left at the very top
  await app.go(1);
  await app.go(-1);
  assert.equal(app.y, 0, 'a saved top also wins');
});
