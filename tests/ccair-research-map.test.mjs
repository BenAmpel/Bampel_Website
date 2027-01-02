// The research map on /ccair/research/ (ResearchMap in ccair-pages.jsx): the four areas are buttons only once there is a
// map for them to act on, a failed load of the 3D script is tried again on the next visit, and a change to the
// reduced-motion setting reaches a map that is already drawn. Runs the built app in jsdom with a stand-in for three.js.
// Run after `npm run build:ccair`: node --test tests/ccair-research-map.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);

const tick = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end; await tick(10)) if (check()) return;
  assert.fail(`timed out waiting for ${what}`);
}

const windows = [];
afterEach(() => { windows.splice(0).forEach((w) => w.close()); });

async function boot() {
  const dom = new JSDOM(read('research/index.html'), { url: 'http://localhost/ccair/research/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  windows.push(w);
  w.fetch = (url) => {
    const name = /data\/([\w-]+)\.json/.exec(url)[1];
    let body = {};
    try { body = JSON.parse(read(`data/${name}.json`)); } catch { /* not a file in the repo */ }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  };
  const motion = new Set();
  w.matchMedia = (query) => ({
    matches: false, addListener() {}, removeListener() {},
    addEventListener(type, fn) { if (query.includes('reduced-motion')) motion.add(fn); },
    removeEventListener(type, fn) { motion.delete(fn); },
  });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {};
  w.HTMLCanvasElement.prototype.getContext = () => ({ getExtension: () => null }); // a browser with WebGL
  for (const code of SCRIPTS) w.eval(code);
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  const d = w.document;
  const script = () => d.querySelector('script[src$="site-3d.min.js"]');
  const key = () => [...d.querySelectorAll('.ccair-map__area')];
  const buttons = () => d.querySelectorAll('button.ccair-map__area').length;
  const views = [];
  const arrive = () => {
    w.Site3D = {
      supported: () => true,
      heroData: { fromPublications: () => ({}) },
      hero: { create: () => { const v = { focused: [], disposed: false, focus(g) { this.focused.push(g); }, setTheme() {}, dispose() { this.disposed = true; } }; views.push(v); return v; } },
    };
    script().dispatchEvent(new w.Event('load'));
  };
  const go = (href) => d.querySelector(`a[href="${href}"]`).click();
  await until(script, 'the 3D script to be asked for');
  return { w, d, motion, script, key, buttons, views, arrive, go };
}

test('the areas are a plain key until the map can act on them, then buttons', async () => {
  const app = await boot();
  assert.equal(app.key().length, 4);
  assert.equal(app.buttons(), 0, 'no buttons while the 3D script is still on its way');
  app.arrive();
  await until(() => app.buttons() === 4, 'four buttons');
  app.key()[1].click();
  await until(() => app.views[0].focused.at(-1) === 1, 'the map to bring the area forward');
  assert.equal(app.key()[1].getAttribute('aria-pressed'), 'true');
});

test('a failed load of the 3D script is tried again on the next visit', async () => {
  const app = await boot();
  const first = app.script();
  first.dispatchEvent(new app.w.Event('error'));
  await until(() => !app.d.querySelector('.ccair-constellation'), 'the empty box to go');
  assert.equal(app.buttons(), 0);
  app.go('/ccair/');
  await until(() => !app.d.querySelector('.ccair-map'), 'the home page');
  app.go('/ccair/research/');
  await until(() => app.script() && app.script() !== first, 'a second request for the script');
  app.arrive();
  await until(() => app.buttons() === 4, 'the map on the second visit');
});

test('turning reduced motion on while the page is open makes the map again', async () => {
  const app = await boot();
  app.arrive();
  await until(() => app.views.length === 1, 'the first map');
  app.motion.forEach((fn) => fn({ matches: true }));
  await until(() => app.views.length === 2, 'a new map');
  assert.equal(app.views[0].disposed, true);
  assert.equal(app.views[1].disposed, false);
  assert.equal(app.buttons(), 4, 'the buttons stay, so keyboard focus is not lost');
});

const hint = (app) => [...app.d.querySelectorAll('#map p span')].find((e) => e.textContent.trim() === 'Choose an area to bring it forward.');
const shown = (app) => !!hint(app) && !hint(app).classList.contains('map-hint--off');

test('the "Choose an area" sentence shows only once the areas are buttons', async () => {
  const app = await boot();
  assert.ok(hint(app), 'its place is held');
  assert.equal(shown(app), false);
  app.arrive();
  await until(() => shown(app), 'the sentence');
  assert.match(read('assets/ccair.css'), /\.map-hint--off \{ visibility: hidden; \}/);
});

test('without a map the "Choose an area" sentence stays hidden', async () => {
  const app = await boot();
  app.script().dispatchEvent(new app.w.Event('error'));
  await until(() => !app.d.querySelector('.ccair-constellation'), 'the empty box to go');
  assert.equal(shown(app), false);
});
