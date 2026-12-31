// /research/ landmarks on the built site. Run after a build: node --test tests/research-landmarks.test.mjs
// (reads ./public, or the folder in RESEARCH_SITE). axe rule landmark-complementary-is-top-level: an <aside> or
// role="complementary" must not sit inside another landmark (a section with an accessible name counts as one).
// The research widgets' side panels are role="group" divs for that reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.RESEARCH_SITE || path.join(ROOT, 'public'));
const doc = new JSDOM(fs.readFileSync(path.join(SITE, 'research', 'index.html'), 'utf8')).window.document;

const LANDMARK = 'nav, header, footer, form, section, article, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="region"], [role="complementary"], [role="search"], [role="form"]';
const named = (el) => el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby');
const isLandmark = (el) => {
  const role = el.getAttribute('role');
  if (role) return /^(navigation|banner|contentinfo|region|complementary|search|form)$/.test(role);
  const tag = el.tagName.toLowerCase();
  if (tag === 'nav' || tag === 'aside') return true;
  if (tag === 'header' || tag === 'footer') return !el.closest('article, aside, main, nav, section');
  return named(el); // section, article, form: a landmark only with an accessible name
};

test('no complementary landmark is nested in another landmark on /research/', () => {
  const bad = [];
  for (const el of doc.querySelectorAll('aside, [role="complementary"]')) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.matches(LANDMARK) && isLandmark(p)) {
        bad.push(`${el.className || el.tagName} inside ${p.tagName.toLowerCase()}${p.id ? '#' + p.id : ''}`);
        break;
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('/research/ keeps one h1 and main#main', () => {
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelectorAll('main#main').length, 1);
});
