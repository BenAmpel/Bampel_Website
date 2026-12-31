// CCAIR back and forward: the scroll position of the history entry comes back, focus stays on screen, and a clicked link
// still starts at the top. Runs the built app in jsdom, which has no layout, so scrolling and element boxes are faked.
// Every case runs with the Navigation API (faked) and without it (the pathname fallback).
// Run after `npm run build:ccair`: node --test tests/ccair-back-scroll.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));
// Not assert.equal: printing the difference between two jsdom elements stalls the run.
const same = (actual, expected, label) => assert.ok(actual === expected, `${label || 'focus'}: on <${actual.tagName.toLowerCase()} ${actual.getAttribute('href') || ''}> ${actual.textContent.trim().slice(0, 40)}`);
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 3, `${label}: scrollY ${actual}, expected ${expected}`);

// An open window's timers would keep the process alive after a failed assertion.
const windows = [];
afterEach(() => windows.splice(0).forEach((w) => w.close()));

async function boot({ path = '/ccair/', navigationApi = true, viewTransitions = false } = {}) {
  const dom = new JSDOM(read('index.html'), { url: 'http://localhost' + path, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, doc = w.document;
  windows.push(w);
  const env = { w, doc, y: 0, height: 10000, boxes: [], lost: 0 }; // boxes: [selector, top in the document]
  w.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(read(url.replace('/ccair/', ''))) });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;

  const clamp = (top) => Math.max(0, Math.min(top, env.height - w.innerHeight));
  Object.defineProperty(w, 'scrollY', { get: () => env.y });
  Object.defineProperty(doc.documentElement, 'scrollHeight', { get: () => env.height });
  // The open menu locks the page (overflow hidden on <html>), so a scroll made then goes nowhere.
  w.scrollTo = (a, b) => {
    if (doc.documentElement.classList.contains('menu-open')) { env.lost += 1; return; }
    env.y = clamp(typeof a === 'object' ? a.top : b);
  };
  w.Element.prototype.getBoundingClientRect = function () {
    const box = env.boxes.find(([selector]) => this.matches(selector));
    // Unlisted elements are off screen, except the sticky nav at the top of the window.
    const top = this.matches('.nav') ? 0 : box ? box[1] - env.y : -100000;
    return { top, bottom: top + 20, height: 20, width: 100, left: 0, right: 100 };
  };
  if (navigationApi) {
    // One key per history entry, kept in history.state so it survives the Publications page's replaceState.
    const push = w.history.pushState.bind(w.history), replace = w.history.replaceState.bind(w.history);
    let n = 0;
    w.history.pushState = (s, t, url) => push({ key: 'k' + ++n }, t, url);
    w.history.replaceState = (s, t, url) => replace(w.history.state, t, url);
    w.navigation = { get currentEntry() { return { key: w.history.state?.key || 'k0' }; } };
  }
  if (viewTransitions) {
    doc.startViewTransition = (update) => {
      const finished = new Promise((r) => setTimeout(() => { update(); r(); }, 40));
      return { finished, skipTransition() {} };
    };
  }
  for (const code of SCRIPTS) w.eval(code);
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  await tick(300);

  env.click = async (href, scope = '.nav') => { doc.querySelector(`${scope} a[href="${href}"]`).click(); await tick(); };
  env.go = async (delta, wait = 80) => {
    await new Promise((r) => { w.addEventListener('popstate', r, { once: true }); w.history.go(delta); });
    await tick(wait);
  };
  env.focused = () => doc.activeElement;
  env.h1 = () => doc.querySelector('main h1');
  return env;
}

for (const navigationApi of [true, false]) {
  const mode = navigationApi ? 'Navigation API' : 'pathname fallback';

  test(`${mode}: back and forward restore the position, and focus returns to the link left by`, async () => {
    const app = await boot({ navigationApi });
    const link = 'main a[href="/ccair/publications/"]';
    app.boxes = [[link, 1900]];
    app.y = 1800;
    await app.click('/ccair/publications/', 'main');
    assert.equal(app.y, 0, 'a clicked link starts at the top');
    same(app.focused(), app.h1(), 'a clicked link focuses the h1');

    app.boxes = [[link, 1900], ['main h2', 700]];
    app.y = 650;
    await app.go(-1);
    near(app.y, 1800, 'back');
    same(app.focused(), app.doc.querySelector(link), 'focus returns to the link left by');

    await app.go(1);
    near(app.y, 650, 'forward');
    same(app.focused(), app.doc.querySelector('main h2'), 'left by back: the first heading on screen');
    assert.equal(app.focused().getAttribute('tabindex'), '-1');
  });

  test(`${mode}: a link off screen is not focused, and main is the last resort`, async () => {
    const app = await boot({ navigationApi });
    app.boxes = [['main a[href="/ccair/publications/"]', 100]]; // above the window at 1800
    app.y = 1800;
    await app.click('/ccair/publications/', 'main');
    await app.go(-1);
    near(app.y, 1800, 'back');
    same(app.focused(), app.doc.querySelector('main'));
  });

  test(`${mode}: a position of 0 focuses the h1; a clicked link ignores a saved position`, async () => {
    const app = await boot({ navigationApi });
    await app.click('/ccair/publications/');
    app.y = 900;
    await app.click('/ccair/people/');
    await app.go(-2);
    assert.equal(app.y, 0);
    same(app.focused(), app.h1());
    await app.click('/ccair/publications/');
    assert.equal(app.y, 0, 'clicked link');
    same(app.focused(), app.h1());
  });

  test(`${mode}: a filtered list keeps its position through replaceState`, async () => {
    const app = await boot({ navigationApi });
    await app.click('/ccair/publications/');
    app.w.history.replaceState(null, '', '/ccair/publications/?type=journal'); // as the filter effect does
    app.y = 1200;
    await app.click('/ccair/people/');
    await app.go(-1);
    near(app.y, 1200, 'back');
    assert.equal(app.w.location.search, '?type=journal');
  });

  test(`${mode}: back with the menu open restores the position, and focus does not stay in the menu`, async () => {
    const app = await boot({ navigationApi });
    app.y = 1800;
    await app.click('/ccair/publications/');
    app.y = 0;
    await app.go(-1); // home, then forward again so the entry left by the menu link is a click
    await app.click('/ccair/people/');
    app.boxes = [['.sheet a', app.y + 100]];
    app.y = 600;
    app.doc.querySelector('.menu-btn').click();
    await tick();
    assert.ok(app.doc.documentElement.classList.contains('menu-open'), 'the menu is open');
    app.boxes = [['.sheet a', 1900], ['main h2', 1900]];
    await app.go(-1);
    near(app.y, 1800, 'back');
    assert.equal(app.lost, 0, 'no scroll was tried while the menu locked the page');
    assert.ok(app.focused() !== app.doc.body && !app.focused().closest('.sheet'), 'focus is on the page');
  });

  test(`${mode}: waits for a short page to grow`, async () => {
    const app = await boot({ navigationApi });
    app.y = 3000;
    await app.click('/ccair/people/');
    app.height = 1000;
    await app.go(-1);
    assert.ok(app.y < 300, 'clamped while short');
    app.height = 10000;
    await tick();
    near(app.y, 3000, 'after the page grew');
  });

  test(`${mode}: the visitor's input cancels the wait`, async () => {
    const app = await boot({ navigationApi });
    app.y = 3000;
    await app.click('/ccair/people/');
    app.height = 1000;
    await app.go(-1);
    app.w.dispatchEvent(new app.w.Event('wheel'));
    app.y = 40;
    app.height = 10000;
    await tick();
    assert.equal(app.y, 40);
  });

  test(`${mode}: two quick backs do not overwrite a saved position`, async () => {
    const app = await boot({ navigationApi, viewTransitions: true });
    app.y = 500;
    await app.click('/ccair/publications/');
    app.y = 1500;
    await app.click('/ccair/people/');
    app.y = 700;
    await app.click('/ccair/about/');
    app.y = 900;
    await app.go(-1, 0); // back again before the page has changed
    await app.go(-1, 250);
    near(app.y, 1500, 'two backs');
    await app.go(1, 150);
    near(app.y, 700, 'forward to the page that was never shown');
    await app.go(1, 150);
    near(app.y, 900, 'forward');
  });
}

test('Navigation API: two visits to one page keep their own positions', async () => {
  const app = await boot();
  await app.click('/ccair/publications/');
  app.y = 400;
  await app.click('/ccair/people/');
  await app.click('/ccair/publications/');
  app.y = 800;
  await app.click('/ccair/people/');
  await app.go(-1);
  near(app.y, 800, 'second visit');
  await app.go(-1); // people
  await app.go(-1);
  near(app.y, 400, 'first visit');
});

// Scroll restoration is handed to the app only once it has drawn a page. If react-dom or boot.js is lost, the bundle still
// runs but nothing mounts, and the browser must keep restoring the position on the static page after reload and Back.
test('the bundle leaves scroll restoration to the browser until the app mounts', async () => {
  const dom = new JSDOM(read('publications/index.html'), { url: 'http://localhost/ccair/publications/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  windows.push(w);
  w.history.scrollRestoration = 'auto'; // jsdom has no scroll restoration of its own
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(read(url.replace('/ccair/', ''))) });
  w.scrollTo = () => {};
  for (const code of SCRIPTS) w.eval(code);
  await tick();
  assert.equal(w.history.scrollRestoration, 'auto', 'not mounted');
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  await tick(300);
  assert.equal(w.history.scrollRestoration, 'manual', 'mounted');
});
