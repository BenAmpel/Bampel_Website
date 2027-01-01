// The view a visitor gets when a CCAIR page component throws (ErrorBoundary in ccair-app.jsx): one h1, a reload button
// and a link back into the center, with the nav still working and focus handled. A bad data file no longer crashes a
// page (ccair-data.jsx drops bad records), so the crash is made by swapping in a component that throws, one that only
// draws once the page's data file has arrived. Runs the built app in jsdom.
// Run after `npm run build:ccair`: node --test tests/ccair-crash-view.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);
const H1 = 'We could not show this page';

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const windows = [];
afterEach(() => { windows.splice(0).forEach((w) => w.close()); });

// The component each page draws from a data file. broken: the files whose component throws. held: nothing answers for
// them until release() is called.
const DRAWS = { materials: 'Status', publications: 'PublicationItem' };
async function boot(path, shell, broken, { held = false } = {}) {
  const dom = new JSDOM(read(shell), { url: 'http://localhost' + path, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  windows.push(w);
  let release;
  const gate = held ? new Promise((r) => { release = r; }) : Promise.resolve();
  w.fetch = (url) => {
    const name = /data\/([\w-]+)\.json/.exec(url)[1];
    const bad = broken.includes(name);
    return (bad ? gate : Promise.resolve()).then(() => ({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(read(`data/${name}.json`))) }));
  };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {};
  for (const code of SCRIPTS) w.eval(code);
  for (const name of broken) w[DRAWS[name]] = () => { throw new Error(`test crash in ${DRAWS[name]}`); };
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  await tick(250);
  const d = w.document;
  const h1s = () => [...d.querySelectorAll('h1')].map((e) => e.textContent);
  const link = () => d.querySelector('main a.btn');
  const nav = async (path) => { const a = d.querySelector(`.nav-links a[href="${path}"]`); a.focus(); a.click(); await tick(); };
  const focusLog = [];
  d.addEventListener('focusin', (e) => focusLog.push(`${e.target.tagName} ${e.target.textContent}`));
  return { w, d, h1s, link, nav, focusLog, release: async () => { release(); await tick(150); } };
}

function assertCrashView(app, href, label) {
  assert.deepEqual(app.h1s(), [H1]);
  assert.equal(app.d.querySelectorAll('main#main-content').length, 1);
  assert.equal(app.d.querySelector('a.skip').getAttribute('href'), '#main-content');
  const button = app.d.querySelector('main button');
  assert.equal(button.textContent, 'Reload the page');
  assert.equal(button.type, 'button');
  assert.equal(app.link().getAttribute('href'), href);
  assert.equal(app.link().textContent, label);
  assert.ok(app.d.querySelector('header.nav .nav-links a'), 'nav');
  assert.ok(app.d.querySelector('footer'), 'footer');
  assert.equal(app.d.querySelector('main [aria-live], main [role="alert"]'), null, 'focus announces it, not a live region');
}

test('a crash on first load shows the crash view and takes no focus', async () => {
  const app = await boot('/ccair/materials/', 'materials/index.html', ['materials']);
  assertCrashView(app, '/ccair/', 'CCAIR home page');
  assert.equal(app.d.activeElement, app.d.body);
});

test('the home link leaves a crashed page for a working home page', async () => {
  const app = await boot('/ccair/materials/', 'materials/index.html', ['materials']);
  app.link().click();
  await tick();
  assert.equal(app.w.location.pathname, '/ccair/');
  assert.deepEqual(app.h1s(), ['Center for CyberAI Research']);
});

test('navigating to a crashing page focuses its h1 once; the nav, Back and a second visit still work', async () => {
  const app = await boot('/ccair/contact/', 'contact/index.html', ['materials']);
  const go = async (direction) => { await new Promise((r) => { app.w.addEventListener('popstate', r, { once: true }); app.w.history[direction](); }); await tick(); };
  for (const visit of [1, 2]) {
    app.focusLog.length = 0;
    app.d.querySelector('a.skip').focus();
    const a = app.d.createElement('a');
    a.href = '/ccair/materials/';
    app.d.body.appendChild(a);
    a.click();
    a.remove();
    await tick();
    assertCrashView(app, '/ccair/', 'CCAIR home page');
    assert.deepEqual(app.focusLog.filter((f) => f.startsWith('H1')), [`H1 ${H1}`], `visit ${visit}`);
    await app.nav('/ccair/people/');
    assert.deepEqual(app.h1s(), ['The people behind CCAIR']);
  }
  await go('back');
  assertCrashView(app, '/ccair/', 'CCAIR home page');
  assert.equal(app.d.activeElement.textContent, H1);
});

test('data that crashes the page after it drew moves focus from the page to the crash h1', async () => {
  const app = await boot('/ccair/publications/', 'publications/index.html', ['publications'], { held: true });
  const h1 = app.d.querySelector('main h1');
  assert.notEqual(h1.textContent, H1);
  h1.setAttribute('tabindex', '-1');
  h1.focus();
  app.focusLog.length = 0;
  await app.release();
  assertCrashView(app, '/ccair/', 'CCAIR home page');
  assert.equal(app.d.activeElement.textContent, H1);
  assert.equal(app.focusLog.length, 1);
});

test('a late crash leaves focus alone when it is in the nav or nowhere', async () => {
  for (const where of ['.nav-links a', null]) {
    const app = await boot('/ccair/publications/', 'publications/index.html', ['publications'], { held: true });
    const target = where ? app.d.querySelector(where) : app.d.body;
    if (where) target.focus();
    await app.release();
    assertCrashView(app, '/ccair/', 'CCAIR home page');
    assert.equal(app.d.activeElement, target);
  }
});

test('a crashed home page links to Contact, which renders', async () => {
  const app = await boot('/ccair/', 'index.html', ['publications']);
  assertCrashView(app, '/ccair/contact/', 'Contact the center');
  app.link().click();
  await tick();
  assert.equal(app.w.location.pathname, '/ccair/contact/');
  assert.notEqual(app.h1s()[0], H1);
  assert.equal(app.h1s().length, 1);
  assert.equal(app.d.activeElement, app.d.querySelector('main h1'));
});
