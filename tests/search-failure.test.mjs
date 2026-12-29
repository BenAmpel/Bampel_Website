// The search dialog when loading fails or stalls, when nothing matches, and on a broken ?q= address. Runs the real
// assets/js/wowchemy-search.js in the dialog markup of the built home page, with the vendored Fuse; only the network,
// the clock and the Fuse <script> element are faked. CI runs it through the import in tests/keyboard-a11y.test.mjs.
// Alone: node --test tests/search-failure.test.mjs (reads ./public, or KEYBOARD_A11Y_SITE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { pinNamedPages } from '../assets/js/search-pin.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.KEYBOARD_A11Y_SITE || path.join(ROOT, 'public'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const INDEX = [
  { title: 'Voice phishing detector', summary: 'vishing audio', content: '', section: 'publication', relpermalink: '/p/1/', date: 2 },
  { title: 'Teaching cases', summary: 'classroom', content: '', section: 'post', relpermalink: '/p/2/', date: 1 },
];

// One page load. `fetch` calls and Fuse <script> elements wait until the test answers them.
function load({ search = '', fuseLoaded = true } = {}) {
  const built = new JSDOM(read(SITE, 'index.html')).window.document;
  const dom = new JSDOM(`<!doctype html><body>${built.querySelector('#search').outerHTML}
    ${built.querySelector('#search-hit-fuse-template').outerHTML}</body>`,
  { url: `https://bampel.test/${search}`, runScripts: 'outside-only' });
  const { window } = dom;
  const d = window.document;

  let now = 0, ids = 0;
  const timers = new Map();
  window.setTimeout = (fn, ms) => (timers.set(++ids, { fn, at: now + ms }), ids);
  window.clearTimeout = (id) => timers.delete(id);

  const vendor = path.join(ROOT, 'static/vendor/fuse');
  const installFuse = () => window.eval(read(vendor, fs.readdirSync(vendor)[0], 'fuse.min.js'));
  if (fuseLoaded) installFuse();
  const scripts = [];
  d.head.appendChild = (s) => (scripts.push(s), s);

  const requests = [];
  window.fetch = () => new window.Promise((resolve, reject) => {
    requests.push({
      answer: (body, status = 200) => resolve({ ok: status < 400, status, json: () => window.Promise.resolve(body) }),
      fail: () => reject(new Error('offline')),
    });
  });
  window.console.warn = () => {};

  const source = read(ROOT, 'assets/js/wowchemy-search.js').replace(/^import .*$/gm, '');
  window.__pin = pinNamedPages;
  const params = {
    search_config: { indexURI: '/index.json', threshold: 0.3, minLength: 1, fuseURI: '/fuse.js', fuseSRI: '' },
    i18n: { results: 'results found', no_results: 'No results found' },
    content_type: {},
  };
  const box = d.getElementById('search-query');
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };
  const page = {
    window, d, box, requests, scripts, installFuse, flush,
    start() {
      window.eval(`{ const {search_config, i18n, content_type} = ${JSON.stringify(params)}; const pinNamedPages = window.__pin;\n${source}\n}`);
    },
    async tick(ms) {
      const until = now + ms;
      for (;;) {
        await flush();
        const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
      await flush();
    },
    async open() { d.body.classList.add('searching'); box.focus(); await flush(); },
    async close() { d.body.classList.remove('searching'); box.blur(); await flush(); },
    async type(text, key = 'x') {
      box.value = text;
      box.dispatchEvent(new window.KeyboardEvent('keyup', { key, bubbles: true }));
      await page.tick(250);
    },
    // What is on screen: the dialog's text without hidden blocks and the live region.
    shown() {
      const copy = d.getElementById('search').cloneNode(true);
      copy.querySelectorAll('[hidden], [role="status"]').forEach((el) => el.remove());
      return copy.textContent.replace(/\s+/g, ' ');
    },
    said: () => d.querySelector('#search [role="status"]')?.textContent ?? '',
    button: () => [...d.querySelectorAll('#search button')].find((b) => b.textContent.trim() === 'Try again' && !b.closest('[hidden]')),
    links: () => [...d.querySelectorAll('.search-hit a')].map((a) => a.getAttribute('href')),
  };
  return page;
}

const FAILED = /Search did not load\. Check your connection and try again\./;

async function failedPage(how) {
  const p = load({ fuseLoaded: how !== 'fuse' });
  p.start();
  await p.open();
  await p.type('vishing');
  if (how === 'fuse') { p.requests[0].answer(INDEX); p.scripts[0].onerror(); }
  else if (how === 'offline') p.requests[0].fail();
  else p.requests[0].answer([], how);
  await p.tick(1000);
  return p;
}

test('search states: the built dialog ships an empty live region and hidden messages with the section links', () => {
  const d = new JSDOM(read(SITE, 'index.html')).window.document;
  const status = d.querySelector('#search [role="status"]');
  assert.ok(status, 'live region');
  assert.equal(status.textContent, '');
  assert.ok(d.querySelector('#search-failed').hidden && d.querySelector('#search-none').hidden);
  assert.deepEqual([...d.querySelectorAll('#search-none a')].map((a) => a.getAttribute('href')),
    ['/research/', '/publications/', '/teaching/', '/cv/']);
  for (const href of ['research', 'publications', 'teaching', 'cv']) assert.ok(fs.existsSync(path.join(SITE, href, 'index.html')), href);
});

for (const how of [500, 404, 'offline', 'fuse']) {
  test(`search states: a failed load (${how}) says so, and "Try again" runs the typed query`, async () => {
    const p = await failedPage(how);
    assert.match(p.shown(), FAILED);
    assert.match(p.said(), FAILED);
    assert.doesNotMatch(p.shown(), /No results/);
    const button = p.button();
    assert.ok(button, 'a Try again button');
    button.focus();
    button.click();
    await p.flush();
    assert.match(p.shown(), /Trying again/);
    if (how === 'fuse') { p.installFuse(); p.scripts[1].onload(); }
    p.requests[1].answer(INDEX);
    await p.tick(1000);
    assert.deepEqual(p.links(), ['/p/1/']);
    assert.doesNotMatch(p.shown(), FAILED);
    assert.equal(p.d.activeElement, p.box, 'focus moves from the vanished button to the search box');
    assert.equal(p.said(), 'vishing: 1 results found');
  });
}

test('search states: a stalled load times out, and its late answer does not replace the newer one', async () => {
  const p = load();
  p.start();
  await p.open();
  await p.type('vishing');
  await p.tick(14000);
  assert.doesNotMatch(p.shown(), FAILED, 'a slow connection gets time');
  await p.tick(2000);
  assert.match(p.shown(), FAILED);
  p.button().click();
  p.requests[0].answer([{ ...INDEX[0], relpermalink: '/stale/' }]);
  await p.flush();
  assert.deepEqual(p.links(), [], 'the timed-out answer is ignored');
  p.requests[1].answer(INDEX);
  await p.tick(20000);
  assert.deepEqual(p.links(), ['/p/1/']);
  assert.doesNotMatch(p.shown(), FAILED, 'no leftover timer');
});

test('search states: after a failure, typing does not reload; Enter and reopening the dialog do', async () => {
  const p = await failedPage(500);
  await p.type('vishin');
  p.box.blur();
  p.box.focus();
  assert.equal(p.requests.length, 1);
  await p.type('vishing', 'Enter');
  assert.equal(p.requests.length, 2);
  p.requests[1].fail();
  await p.tick(1000);
  assert.match(p.shown(), FAILED);
  await p.close();
  await p.open();
  assert.equal(p.requests.length, 3);
});

test('search states: a second failure in a row is announced again', async () => {
  const p = await failedPage(500);
  const heard = [];
  new p.window.MutationObserver(() => heard.push(p.said()))
    .observe(p.d.querySelector('#search [role="status"]') ?? p.d.body, { childList: true });
  p.button()?.click();
  p.requests[1]?.answer([], 500);
  await p.tick(1000);
  assert.equal(heard.at(-1), 'Search did not load. Check your connection and try again.');
  assert.ok(heard.includes(''), 'cleared in between, so the same sentence is a change');
});

test('search states: a broken ?q= address does not throw, and valid ones decode as before', async () => {
  for (const [search, value] of [['?q=%', '%'], ['?q=100%', '100%'], ['?q=%E0%A4%A', '%E0%A4%A'],
    ['?q=voice%20phishing%', 'voice phishing%'], ['?q=a%2Bb', 'a b'], ['?q=voice+phishing', 'voice phishing'],
    ['?q=caf%C3%A9&x=1', 'café']]) {
    const p = load({ search });
    assert.doesNotThrow(() => p.start(), search);
    assert.equal(p.box.value, value, search);
    p.requests[0].answer(INDEX);
    await p.tick(1000);
    await p.type('vishing');
    assert.deepEqual(p.links(), ['/p/1/'], search);
  }
});

test('search states: no match gives a sentence and section links, never the query as markup', async () => {
  const p = load();
  p.start();
  await p.open();
  p.requests[0].answer(INDEX);
  const query = '<img src=x onerror=alert(1)>zzzzqqqq';
  await p.type(query);
  assert.match(p.shown(), /No results found\. Try a different word, or go to one of these pages\..*Research.*Publications.*Teaching.*CV/);
  assert.equal(p.d.querySelector('#search img'), null);
  await p.tick(1000);
  assert.match(p.said(), /No results found/);
  await p.type('vishing');
  assert.doesNotMatch(p.shown(), /No results/);
  await p.type('');
  assert.doesNotMatch(p.shown(), /No results/);
  assert.equal(p.said(), '');
});

test('search states: only the settled query is announced, as one short line', async () => {
  const p = load();
  p.start();
  await p.open();
  p.requests[0].answer(INDEX);
  const heard = [];
  new p.window.MutationObserver(() => heard.push(p.said()))
    .observe(p.d.querySelector('#search [role="status"]') ?? p.d.body, { childList: true });
  for (const text of ['v', 'vi', 'vis', 'vish']) await p.type(text);
  await p.tick(1000);
  await p.type('vish', 'Shift');
  await p.tick(1000);
  assert.deepEqual(heard, ['vish: 1 results found']);
});
