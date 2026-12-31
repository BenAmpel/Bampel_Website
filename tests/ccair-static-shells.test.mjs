// Every CCAIR route ships static content before JavaScript runs: one main#main-content, one h1 and a skip link
// whose target exists (the home route was missed until 2026-12-08). The app replaces #root on mount, so none of it
// stays in the DOM. Run after the build: node --test tests/ccair-static-shells.test.mjs
// Reads public/ccair/ when a Hugo build exists, else static/ccair/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.existsSync(path.join(ROOT, 'public/ccair/index.html')) ? 'public/ccair' : 'static/ccair';
const ROUTES = ['', 'research/', 'publications/', 'people/', 'resources/', 'materials/', 'about/', 'contact/'];

for (const r of ROUTES) {
  test(`/ccair/${r} has one main#main-content, one h1 and a resolving skip link`, () => {
    const file = path.join(ROOT, base, r, 'index.html');
    const d = new JSDOM(fs.readFileSync(file, 'utf8')).window.document;
    assert.equal(d.querySelectorAll('main').length, 1);
    assert.equal(d.querySelectorAll('main#main-content').length, 1);
    assert.equal(d.querySelectorAll('h1').length, 1);
    assert.ok(d.querySelector('main#main-content h1'));
    const skip = d.querySelector('a.skip');
    assert.ok(skip);
    assert.ok(d.querySelector(skip.getAttribute('href')));
  });
}

test('the home shell links to every other CCAIR route from inside main', () => {
  const d = new JSDOM(fs.readFileSync(path.join(ROOT, base, 'index.html'), 'utf8')).window.document;
  const hrefs = [...d.querySelectorAll('main a[href]')].map((a) => a.getAttribute('href'));
  for (const r of ROUTES.slice(1)) assert.ok(hrefs.includes(`/ccair/${r}`), r);
  assert.match(d.querySelector('main').textContent, /four research areas/);
});

test('the contact shell shows the contact route without JavaScript: a mailto link and the director address', () => {
  const d = new JSDOM(fs.readFileSync(path.join(ROOT, base, 'contact/index.html'), 'utf8')).window.document;
  const mail = [...d.querySelectorAll('main#main-content a[href^="mailto:"]')];
  assert.ok(mail.length >= 1, 'no mailto link inside main');
  assert.ok(mail.every((a) => /^mailto:[^@\s]+@[^@\s]+$/.test(a.getAttribute('href'))));
  assert.ok(d.querySelector('main#main-content address.contact-lines'));
  assert.equal(d.querySelectorAll('main#main-content [style*="undefined"]').length, 0);
});

test('the about shell shows the page sections without JavaScript, from the page source', () => {
  const d = new JSDOM(fs.readFileSync(path.join(ROOT, base, 'about/index.html'), 'utf8')).window.document;
  const h2 = [...d.querySelectorAll('main#main-content h2')].map((h) => h.textContent);
  for (const t of ['Talent pipeline', 'Courses', 'Research support', 'Friends of CCAIR', 'Governance', 'Strategic environment']) assert.ok(h2.includes(t), t);
  assert.ok(d.querySelectorAll('main#main-content li.static-item').length >= 20);
  assert.equal(d.querySelectorAll('main#main-content [style*="undefined"]').length, 0);
  assert.equal(d.querySelectorAll('main#main-content h1').length, 1);
});

test('the materials shell lists the public materials without JavaScript and none of the placeholders', () => {
  const d = new JSDOM(fs.readFileSync(path.join(ROOT, base, 'materials/index.html'), 'utf8')).window.document;
  const main = d.querySelector('main#main-content');
  const items = [...main.querySelectorAll('li.static-item')];
  assert.ok(items.length >= 1, 'no material listed inside main');
  assert.ok(main.querySelector('h2'));
  assert.ok(main.querySelector('a[href^="mailto:"]'));
  assert.doesNotMatch(main.textContent, /to be added|placeholder|ben to confirm|undefined/i);
});
