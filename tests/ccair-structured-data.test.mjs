// JSON-LD on the CCAIR route shells (scripts/build-ccair.js, writeRoutePages).
// Run after the build: node --test tests/ccair-structured-data.test.mjs
// Reads public/ccair when a Hugo build exists, else static/ccair. Every ld+json block must parse; the home page carries
// the center's ResearchOrganization with Georgia State as parentOrganization and the director; each route carries a
// BreadcrumbList (CCAIR home, then the page) whose last address is the page's canonical; the 404 page carries none.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.existsSync(path.join(ROOT, 'public/ccair/index.html')) ? path.join(ROOT, 'public/ccair') : path.join(ROOT, 'static/ccair');
const ROUTES = ['research', 'publications', 'people', 'resources', 'materials', 'about', 'contact'];
const load = (rel) => new JSDOM(fs.readFileSync(path.join(base, rel), 'utf8')).window.document;
const blocks = (rel) => [...load(rel).querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent));
const types = (b) => [].concat(b['@type']);

test('every ld+json block on every CCAIR shell parses', () => {
  for (const rel of ['index.html', '404.html', ...ROUTES.map((r) => `${r}/index.html`)]) {
    assert.ok(Array.isArray(blocks(rel)), rel);
  }
});

test('home carries the center as a ResearchOrganization tied to Georgia State and the director', () => {
  const org = blocks('index.html').find((b) => types(b).includes('ResearchOrganization'));
  assert.ok(org, 'home has a ResearchOrganization block');
  assert.equal(org['@context'], 'https://schema.org');
  assert.equal(org.url, 'https://bampel.com/ccair/');
  assert.match(org.name, /CCAIR/);
  assert.ok(org.description && org.description.length > 40);
  assert.equal(org.parentOrganization.name, 'Georgia State University');
  assert.equal(org.founder.url, 'https://bampel.com/');
  assert.equal(org.founder.name, 'Benjamin M. Ampel');
  assert.match(org.logo, /^https:\/\/bampel\.com\/ccair\/assets\/brand\/.+\.png$/);
  assert.ok(fs.existsSync(path.join(base, org.logo.replace('https://bampel.com/ccair/', ''))), 'logo file exists');
  assert.equal(blocks('index.html').filter((b) => types(b).includes('BreadcrumbList')).length, 0, 'home has no breadcrumb');
});

for (const route of ROUTES) {
  test(`/ccair/${route}/ carries a BreadcrumbList ending at its canonical address`, () => {
    const crumbs = blocks(`${route}/index.html`).filter((b) => types(b).includes('BreadcrumbList'));
    assert.equal(crumbs.length, 1);
    const items = crumbs[0].itemListElement;
    assert.equal(items.length, 2);
    assert.deepEqual(items.map((i) => i.position), [1, 2]);
    assert.equal(items[0].item, 'https://bampel.com/ccair/');
    assert.ok(items[1].name && !/CCAIR$/.test(items[1].name));
    const canonical = load(`${route}/index.html`).querySelector('link[rel="canonical"]').getAttribute('href');
    assert.equal(items[1].item, canonical);
    assert.equal(canonical, `https://bampel.com/ccair/${route}/`);
  });
}

test('the 404 page has no breadcrumb', () => {
  assert.equal(blocks('404.html').filter((b) => types(b).includes('BreadcrumbList')).length, 0);
});
