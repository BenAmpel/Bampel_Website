// CCAIR reading-progress bar without scroll timelines: the script sets it, so it must also follow a page whose height
// changes with no scroll or resize event (search, filters, late data, Try again). jsdom has no layout, so the height,
// the scroll position and ResizeObserver are faked; this checks the wiring, not that a real <html> box resizes.
// Run after `npm run build:ccair`: node --test tests/ccair-progress-bar.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

async function boot(t, scrollTimeline) {
  const dom = new JSDOM(read('about/index.html'), { url: 'http://localhost/ccair/about/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  t.after(() => w.close());
  const env = { w, y: 0, height: 2768, observers: new Set() };
  w.CSS = { supports: () => scrollTimeline };
  w.fetch = () => new Promise(() => {});
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(el) { if (el === w.document.documentElement) env.observers.add(this); }
    unobserve() {}
    disconnect() { env.observers.delete(this); }
  };
  w.scrollTo = () => {};
  Object.defineProperty(w, 'scrollY', { get: () => env.y });
  Object.defineProperty(w.document.documentElement, 'scrollHeight', { get: () => env.height });
  for (const code of SCRIPTS) w.eval(code);
  w.eval("window.appRoot = ReactDOM.createRoot(document.getElementById('root')); appRoot.render(React.createElement(CCAIRApp))");
  await tick(300);
  env.bar = () => w.document.querySelector('.scroll-progress').style.transform;
  env.resize = (height) => { env.height = height; env.observers.forEach((o) => o.callback([], o)); };
  return env;
}

test('fallback progress bar follows a change of page height at the same scroll position', async (t) => {
  const app = await boot(t, false);
  const view = app.w.innerHeight;
  app.y = 500;
  app.height = view + 1000;
  app.w.dispatchEvent(new app.w.Event('scroll'));
  await tick();
  assert.equal(app.bar(), 'scaleX(0.5)', 'follows scrolling');
  app.resize(view + 4000);
  assert.equal(app.bar(), 'scaleX(0.125)', 'taller page');
  app.resize(view + 625);
  assert.equal(app.bar(), 'scaleX(0.8)', 'shorter page');
  app.w.appRoot.unmount();
  await tick();
  assert.equal(app.observers.size, 0, 'observer released on unmount');
});

test('with scroll timelines the script leaves the progress bar to CSS', async (t) => {
  const app = await boot(t, true);
  assert.equal(app.observers.size, 0, 'no height observer');
  app.y = 500;
  app.resize(5000);
  app.w.dispatchEvent(new app.w.Event('scroll'));
  await tick();
  assert.equal(app.bar(), '', 'no inline transform');
});
