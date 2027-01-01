// Page basics for the Pathway Finder (/ccair/pathways/) and the student guides (/ccair/students/), built by
// scripts/build-pathways.mjs and scripts/build-students.mjs.
// Run after a build: node --test tests/pathway-pages.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// Every built page there has exactly one h1, a main#main, a skip link to #main, an absolute https://bampel.com canonical
// URL that ends in the page's own path, a meta description of 110-160 characters, and JSON-LD that parses.
// Across the section, titles are unique, and every page has an og:image whose file exists in the build output.
// Every page also has twitter:title and twitter:description equal to its og:title and og:description.
// Each page has one non-empty og:title, og:description, og:type and twitter:card, an og:url equal to its canonical, and
// a meta description that no other page in the section shares.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
const SECTIONS = ['ccair/pathways', 'ccair/students'];

function pages(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(SITE, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name);
    if (e.isDirectory()) out.push(...pages(r));
    else if (e.name === 'index.html') out.push(r);
  }
  return out;
}

test('built site has the pathway and student pages', () => {
  for (const s of SECTIONS) assert.ok(fs.existsSync(path.join(SITE, s, 'index.html')), `no ${s}/index.html in ${SITE}; run the Hugo build first`);
});

for (const file of SECTIONS.flatMap(pages).sort()) {
  test(`${file}: h1, main, skip link, canonical, description, JSON-LD`, () => {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
    assert.equal(doc.querySelectorAll('h1').length, 1, 'expected exactly one h1');
    assert.equal(doc.querySelectorAll('main#main').length, 1, 'expected exactly one main#main');
    assert.ok(doc.querySelector('a[href="#main"]'), 'no skip link pointing at #main');

    const urlPath = '/' + file.replace(/index\.html$/, '');
    const canon = doc.querySelectorAll('link[rel="canonical"]');
    assert.equal(canon.length, 1, 'expected one canonical link');
    const href = canon[0].getAttribute('href');
    assert.ok(href.startsWith('https://bampel.com/'), `canonical is not an absolute https://bampel.com URL: ${href}`);
    assert.ok(href.endsWith(urlPath), `canonical ${href} does not end in ${urlPath}`);

    const m = doc.querySelectorAll('meta[name="description"]');
    assert.equal(m.length, 1, 'expected one meta description');
    const len = m[0].getAttribute('content').trim().length;
    assert.ok(len >= 110 && len <= 160, `description is ${len} characters, expected 110-160`);

    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      assert.doesNotThrow(() => JSON.parse(s.textContent), 'JSON-LD does not parse');
    }

    const og = doc.querySelectorAll('meta[property="og:image"]');
    assert.equal(og.length, 1, 'expected one og:image');
    assert.ok(imageExists(og[0].getAttribute('content')), `og:image file not found in the build: ${og[0].getAttribute('content')}`);
  });
}

// Pure helpers, so the guard can be shown to fail on a broken fixture.
export function duplicateTitles(titles) {
  const seen = new Map();
  for (const [file, t] of titles) seen.set(t, [...(seen.get(t) || []), file]);
  return [...seen].filter(([, f]) => f.length > 1);
}

function imageExists(url) {
  if (!url) return false;
  let p;
  try { p = new URL(url, 'https://bampel.com/').pathname; } catch { return false; }
  return fs.existsSync(path.join(SITE, decodeURIComponent(p)));
}

test('titles are unique across the pathway and student pages', () => {
  const titles = SECTIONS.flatMap(pages).sort().map((file) => {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
    return [file, (doc.querySelector('title')?.textContent || '').trim()];
  });
  for (const [file, t] of titles) assert.ok(t, `${file} has no title`);
  assert.deepEqual(duplicateTitles(titles), [], 'duplicate titles');
});

// Returns what is wrong with a page's twitter title/description tags compared with its og tags (empty list = fine).
export function twitterTagProblems(doc) {
  const one = (sel) => doc.querySelectorAll(sel);
  const problems = [];
  for (const k of ['title', 'description']) {
    const og = one(`meta[property="og:${k}"]`), tw = one(`meta[name="twitter:${k}"]`);
    if (og.length !== 1) problems.push(`expected one og:${k}, found ${og.length}`);
    if (tw.length !== 1) problems.push(`expected one twitter:${k}, found ${tw.length}`);
    else if (og.length === 1 && !(tw[0].getAttribute('content') || '').trim()) problems.push(`twitter:${k} is empty`);
    else if (og.length === 1 && tw[0].getAttribute('content') !== og[0].getAttribute('content')) problems.push(`twitter:${k} does not match og:${k}`);
  }
  return problems;
}

test('every pathway and student page has twitter:title and twitter:description equal to og', () => {
  for (const file of SECTIONS.flatMap(pages).sort()) {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
    assert.deepEqual(twitterTagProblems(doc), [], file);
  }
});

// Returns what is wrong with a page's other share-preview tags (empty list = fine).
export function shareTagProblems(doc) {
  const problems = [];
  const val = (sel, attr = 'content') => [...doc.querySelectorAll(sel)].map((e) => (e.getAttribute(attr) || '').trim());
  for (const [sel, name] of [['meta[property="og:title"]', 'og:title'], ['meta[property="og:description"]', 'og:description'],
    ['meta[property="og:type"]', 'og:type'], ['meta[property="og:url"]', 'og:url'], ['meta[name="twitter:card"]', 'twitter:card']]) {
    const v = val(sel);
    if (v.length !== 1) problems.push(`expected one ${name}, found ${v.length}`);
    else if (!v[0]) problems.push(`${name} is empty`);
  }
  const canon = val('link[rel="canonical"]', 'href'), ogUrl = val('meta[property="og:url"]');
  if (canon.length === 1 && ogUrl.length === 1 && canon[0] !== ogUrl[0]) problems.push(`og:url ${ogUrl[0]} does not equal canonical ${canon[0]}`);
  return problems;
}

test('every pathway and student page has og title, description, type, url (equal to canonical) and twitter:card', () => {
  for (const file of SECTIONS.flatMap(pages).sort()) {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
    assert.deepEqual(shareTagProblems(doc), [], file);
  }
});

test('meta descriptions are unique across the pathway and student pages', () => {
  const descs = SECTIONS.flatMap(pages).sort().map((file) => {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
    return [file, (doc.querySelector('meta[name="description"]')?.getAttribute('content') || '').trim()];
  });
  assert.deepEqual(duplicateTitles(descs), [], 'duplicate descriptions');
});

test('the guards catch broken fixtures', () => {
  const full = '<link rel="canonical" href="https://bampel.com/a/"><meta property="og:title" content="T"><meta property="og:description" content="D">'
    + '<meta property="og:type" content="website"><meta property="og:url" content="https://bampel.com/a/"><meta name="twitter:card" content="summary_large_image">';
  const f = (h) => new JSDOM(`<head>${h}</head>`).window.document;
  assert.deepEqual(shareTagProblems(f(full)), []);
  assert.equal(shareTagProblems(f(full.replace('og:type', 'og:typo'))).length, 1);
  assert.equal(shareTagProblems(f(full.replace('property="og:url" content="https://bampel.com/a/"', 'property="og:url" content="https://bampel.com/b/"'))).length, 1);
  assert.equal(shareTagProblems(f(full.replace('summary_large_image', ''))).length, 1);
  const frag = (h) => new JSDOM(`<head>${h}</head>`).window.document;
  const og = '<meta property="og:title" content="T"><meta property="og:description" content="D">';
  assert.deepEqual(twitterTagProblems(frag(og + '<meta name="twitter:title" content="T"><meta name="twitter:description" content="D">')), []);
  assert.equal(twitterTagProblems(frag(og + '<meta name="twitter:card" content="summary_large_image">')).length, 2);
  assert.equal(twitterTagProblems(frag(og + '<meta name="twitter:title" content="T"><meta name="twitter:description" content="other">')).length, 1);
  assert.equal(duplicateTitles([['a/', 'Same'], ['b/', 'Same'], ['c/', 'Other']]).length, 1);
  assert.equal(duplicateTitles([['a/', 'One'], ['b/', 'Two']]).length, 0);
  assert.equal(imageExists('https://bampel.com/ccair/no-such-card.png'), false);
  assert.equal(imageExists(''), false);
});

// Script failures, run on the built files. .js .reveal starts invisible and pathways-motion.js adds .js, and the hub's
// quiz box is empty until pathways.js fills it.
const built = (rel) => fs.readFileSync(path.join(SITE, rel), 'utf8');

function scripted(file, { break: broken, edit = (h) => h } = {}) {
  const w = new JSDOM(edit(built(file)), { url: `https://bampel.test/${file.replace(/index\.html$/, '')}`, runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} };
  if (broken) broken(w);
  return w;
}
const run = (w, name) => w.eval(built(`ccair/assets/pathways/${name}`));
const SAMPLES = ['ccair/pathways/index.html', 'ccair/pathways/soc-analyst/index.html', 'ccair/students/skills/index.html'];

test('an error while setting up the reveals never leaves the page marked as scripted', () => {
  const breaks = {
    matchMedia: (w) => { w.matchMedia = () => { throw new Error('boom'); }; },
    IntersectionObserver: (w) => { w.IntersectionObserver = class { constructor() { throw new Error('boom'); } }; }
  };
  for (const file of SAMPLES) {
    const ok = scripted(file);
    run(ok, 'pathways-motion.js');
    assert.ok(ok.document.documentElement.classList.contains('js'), `${file}: a normal run adds .js`);
    for (const [name, broken] of Object.entries(breaks)) {
      const w = scripted(file, { break: broken });
      assert.throws(() => run(w, 'pathways-motion.js'), /boom/);
      assert.ok(!w.document.documentElement.classList.contains('js'), `${file}: ${name} threw, so .reveal must not be hidden`);
    }
  }
});

test('the hub quiz box says the quiz has not loaded until pathways.js takes it over', () => {
  const file = 'ccair/pathways/index.html';
  const note = (w) => w.document.querySelector('#quiz .pf-wait');
  const before = scripted(file);
  assert.ok(note(before), 'server-rendered note inside #quiz');
  assert.equal(note(before).querySelector('a').getAttribute('href'), '#roles');
  assert.ok(before.document.getElementById('roles'));

  run(before, 'pathways.js');
  assert.equal(note(before), null, 'a working quiz removes the note');
  assert.ok(before.document.querySelector('#quiz #pf-start'));

  const broken = scripted(file, { edit: (h) => h.replace(/(id="?pf-data"?>)[\s\S]*?(<\/script>)/, '$1{$2') });
  assert.throws(() => run(broken, 'pathways.js'));
  assert.ok(note(broken), 'broken quiz data leaves the note in place');

});

test('the quiz note waits before showing, and is not shown without JavaScript', () => {
  const css = built('ccair/assets/pathways/pathways.css');
  assert.match(css, /\.pf-wait\{[^}]*animation:[^;}]*3s[^;}]*!important/);
  assert.match(css, /scripting:\s*none\)\{\.pf-wait\{display:none\}/);
});

test('the hub prints the role list when the quiz never ran', () => {
  const css = built('ccair/assets/pathways/pathways.css');
  assert.match(css, /:has\(\.pf-wait\)\) #roles\{display:block!important\}/);
});

// A #fragment jump must leave its target below the sticky header (69px). A target inside a .reveal block also moves up
// 20px after the jump. jsdom has no layout, so this reads the scroll-margin-top rules that match each target.
test('anchor targets have room for the sticky header', () => {
  const css = ['pathways/pathways.css', 'students/students.css'].map((f) => built(`ccair/assets/${f}`)).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{[^{}]*?scroll-margin-top:\s*(\d+)px/g)].map((m) => [m[1].trim(), Number(m[2])]);
  const margin = (el) => Math.max(0, ...rules.filter(([sel]) => el.matches(sel)).map(([, px]) => px));
  const check = (rel, selector, least) => {
    const found = [...new JSDOM(built(rel)).window.document.querySelectorAll(selector)];
    assert.ok(found.length, `${rel}: nothing matches ${selector}`);
    for (const el of found) assert.ok(margin(el) >= least, `${rel} #${el.id}: scroll-margin-top ${margin(el)}px, needs ${least}px`);
  };
  check('ccair/students/data/index.html', 'li.ds h3[id^="ds-"]', 89);
  check('ccair/students/data/phishing/index.html', 'li.ds h3[id^="ds-"]', 89);
  check('ccair/students/index.html', 'article[id^="for-"]', 89);
  check('ccair/pathways/soc-analyst/index.html', 'main section#numbers, main section#references', 69);
});

test('only the topic pages link each dataset to its full catalog entry', () => {
  const links = (rel) => new JSDOM(built(rel)).window.document.querySelectorAll('li.ds a[href^="/ccair/students/data/#"]').length;
  assert.equal(links('ccair/students/data/index.html'), 0);
  const topic = new JSDOM(built('ccair/students/data/phishing/index.html')).window.document;
  assert.equal(links('ccair/students/data/phishing/index.html'), topic.querySelectorAll('li.ds').length);
});

// The catalog page with its filter script running.
function catalog() {
  const dom = new JSDOM(built('ccair/students/data/index.html'), { url: 'https://bampel.com/ccair/students/data/', runScripts: 'outside-only' });
  const { window } = dom;
  window.HTMLElement.prototype.scrollIntoView = function () { window.scrolledTo = this.id; };
  window.eval(built('ccair/assets/students/students.js'));
  const $ = (id) => window.document.getElementById(id);
  return { window, $, status: () => $('ds-status').textContent, pick: (i) => { $('ds-cat').selectedIndex = i; return $('ds-cat').value; } };
}
const soon = () => new Promise((r) => setTimeout(r, 30));

test('a #ds- link to an entry the filter hid clears the filter and goes to it', async () => {
  const { window, $, status, pick } = catalog();
  await soon();
  pick(1);
  $('ds-cat').dispatchEvent(new window.Event('change'));
  const id = window.document.querySelector('li.ds[hidden] h3').id;
  window.location.hash = id;
  await soon();
  assert.equal($(id).closest('li').hidden, false);
  assert.equal($('ds-cat').value, '');
  assert.match(status(), /^Showing \d+ datasets\.$/);
  assert.equal(window.scrolledTo, id);
});

test('a category the browser puts back after Back filters the list again', async () => {
  const { window, $, status, pick } = catalog();
  const value = pick(1); // restored by the browser: no change event
  window.dispatchEvent(new window.Event('pageshow'));
  await soon();
  const shown = [...window.document.querySelectorAll('li.ds:not([hidden])')];
  assert.ok(shown.length && shown.every((li) => li.dataset.cat === value));
  assert.match(status(), new RegExp(`^Showing ${shown.length} of `));
});

// At 200% text, long addresses in an entry and the header links must wrap or scroll, not widen the page.
test('dataset pages have the rules that keep enlarged text on screen', () => {
  const css = built('ccair/assets/students/students.css');
  assert.match(css, /\.ds-list\{[^}]*grid-template-columns:minmax\(0,\s*1fr\)/);
  assert.match(css, /\.ds article\{overflow-wrap:anywhere\}/);
  assert.match(css, /\.students\{overflow-wrap:break-word\}/);
  assert.match(css, /\.top nav\{min-width:0;overflow-x:auto/);
  assert.match(css, /\.ds-controls,\.scroll-progress\{display:none!important\}/); // no bar over printed pages
});
