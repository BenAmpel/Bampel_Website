// Paper-page structured data (layouts/partials/hooks/academic_seo.html) and the home page's Selected Publications.
// Run after a build: node --test tests/academic-seo.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// Every paper page has one ScholarlyArticle whose site-owner author points at the home page's Person node, which the home
// page still defines; the home page's Selected Publications are in the built HTML (crawlers and AI fetchers that run no
// script saw an empty block until 2026-12).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
const PERSON = 'https://bampel.com/#person';
const SECTIONS = ['journal_publication', 'conference_publication', 'workshop_publication'];
const load = (file) => new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8')).window.document;
const blocks = (doc) => [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => [].concat(JSON.parse(s.textContent)));

const papers = SECTIONS.flatMap((sec) => {
  const dir = path.join(SITE, sec);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'page' && fs.existsSync(path.join(dir, e.name, 'index.html')))
    .map((e) => `${sec}/${e.name}/index.html`);
});

test('built site has paper pages', () => {
  assert.ok(papers.length >= 40, `found ${papers.length} paper pages in ${SITE}; run the Hugo build first`);
});

test('home page defines the Person node the papers point at', () => {
  const people = blocks(load('index.html')).filter((d) => d['@type'] === 'Person');
  assert.equal(people.length, 1);
  assert.equal(people[0]['@id'], PERSON);
});

test('every paper links its site-owner author to the Person node', () => {
  for (const file of papers) {
    const arts = blocks(load(file)).filter((d) => d['@type'] === 'ScholarlyArticle');
    assert.equal(arts.length, 1, `${file}: one ScholarlyArticle`);
    const owners = arts[0].author.filter((a) => a['@id'] === PERSON);
    assert.equal(owners.length, 1, `${file}: exactly one author with @id ${PERSON}`);
    assert.equal(owners[0].name, 'Benjamin M. Ampel', file);
    for (const a of arts[0].author) if (a['@id']) assert.equal(a['@id'], PERSON, `${file}: no other author @id`);
  }
});

test('home page Selected Publications are in the HTML, not only drawn by script', () => {
  const doc = load('index.html');
  const wrap = doc.getElementById('selected-pubs');
  assert.ok(wrap, '#selected-pubs exists');
  assert.equal(wrap.hasAttribute('hidden'), false, 'not hidden before scripts run');
  const items = [...doc.querySelectorAll('#selected-pubs-list .pub-item')];
  const pubs = JSON.parse(fs.readFileSync(path.join(SITE, 'data/publications.json'), 'utf8')).filter((p) => p.featured);
  assert.equal(items.length, Math.min(6, pubs.length));
  for (const it of items) {
    const a = it.querySelector('a.pub-title');
    assert.ok(a && fs.existsSync(path.join(SITE, a.getAttribute('href'), 'index.html')), `${a?.getAttribute('href')} is a built page`);
  }
  // Journals come first, as the script ordered them.
  const types = items.map((it) => pubs.find((p) => p.url === it.querySelector('a.pub-title').getAttribute('href')).type);
  assert.deepEqual(types, [...types].sort((x, y) => (x === 'journal' ? 0 : 1) - (y === 'journal' ? 0 : 1)));
});
