// Page basics for the Pathway Finder (/ccair/pathways/) and the student guides (/ccair/students/), built by
// scripts/build-pathways.mjs and scripts/build-students.mjs.
// Run after a build: node --test tests/pathway-pages.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// Every built page there has exactly one h1, a main#main, a skip link to #main, an absolute https://bampel.com canonical
// URL that ends in the page's own path, a meta description of 110-160 characters, and JSON-LD that parses.
// Across the section, titles are unique, and every page has an og:image whose file exists in the build output.
// Every page also has twitter:title and twitter:description equal to its og:title and og:description.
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

test('the guards catch broken fixtures', () => {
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
