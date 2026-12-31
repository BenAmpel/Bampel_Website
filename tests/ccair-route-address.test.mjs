// CCAIR head tags after in-app route changes: canonical, og:url and the titles follow the page on link clicks and on
// back/forward, with no query string; the not-found view has no canonical or og:url and is noindex, as 404.html is.
// Runs the built app in jsdom.
// Run after `npm run build:ccair`: node --test tests/ccair-route-address.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);
const PAGES = ['home', 'research', 'publications', 'people', 'resources', 'materials', 'about', 'contact'];
const pathFor = (page) => (page === 'home' ? '/ccair/' : `/ccair/${page}/`);

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

async function boot(shell, path) {
  const dom = new JSDOM(read(shell), { url: 'http://localhost' + path, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = () => new Promise(() => {});
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {};
  for (const code of SCRIPTS) w.eval(code);
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  await tick(300);
  return w;
}

function head(w) {
  const all = (sel, attr) => [...w.document.querySelectorAll(sel)].map((e) => e.getAttribute(attr));
  return {
    title: w.document.title,
    canonical: all('link[rel="canonical"]', 'href'),
    ogUrl: all('meta[property="og:url"]', 'content'),
    ogTitle: all('meta[property="og:title"]', 'content'),
    twitterTitle: all('meta[name="twitter:title"]', 'content'),
    robots: all('meta[name="robots"]', 'content'),
  };
}

// What the prerendered shell of a page says; the app must arrive at the same values.
function shellHead(page) {
  const w = new JSDOM(read(page === 'notfound' ? '404.html' : page === 'home' ? 'index.html' : `${page}/index.html`)).window;
  return head(w);
}

async function click(w, path) {
  const a = w.document.createElement('a');
  a.href = path;
  w.document.body.appendChild(a);
  a.click();
  a.remove();
  await tick();
}
async function go(w, direction) {
  await new Promise((r) => { w.addEventListener('popstate', r, { once: true }); w.history[direction](); });
  await tick();
}

test('first load leaves every prerendered head as written', async () => {
  for (const page of PAGES) {
    const shell = page === 'home' ? 'index.html' : `${page}/index.html`;
    const w = await boot(shell, pathFor(page));
    assert.deepEqual(head(w), shellHead(page), page);
    assert.deepEqual(head(w).canonical, ['https://bampel.com' + pathFor(page)], page);
    w.close();
  }
});

test('canonical and og:url follow link clicks, back and forward', async () => {
  const w = await boot('index.html', '/ccair/');
  const at = (page, step) => assert.deepEqual(head(w), shellHead(page), step);
  await click(w, '/ccair/publications/'); at('publications', 'home -> publications');
  await click(w, '/ccair/people/'); at('people', 'publications -> people');
  await go(w, 'back'); at('publications', 'back');
  await go(w, 'forward'); at('people', 'forward');
  for (const page of PAGES) { await click(w, pathFor(page)); at(page, 'link to ' + page); }
  w.close();
});

test('a query string never reaches the canonical', async () => {
  const w = await boot('index.html', '/ccair/');
  await click(w, '/ccair/publications/?type=journal');
  assert.equal(w.location.search, '?type=journal');
  assert.deepEqual(head(w), shellHead('publications'));
  w.close();
});

test('not-found has no canonical or og:url; leaving it creates them; going back removes them', async () => {
  const w = await boot('404.html', '/ccair/no-such-page/');
  assert.deepEqual(head(w), shellHead('notfound'), 'first load');
  await click(w, '/ccair/');
  assert.deepEqual(head(w), shellHead('home'), 'not-found -> home');
  await go(w, 'back');
  assert.deepEqual(head(w), shellHead('notfound'), 'back to not-found');
  w.close();
});
