// Each Pathway Finder role page and each student guide page shows "Sources last checked <time>" taken from a reviewed date
// in the data (pathways.json "updated"; students.json "verified" for the guide pages, outcomes.json "updated" for the
// outcomes page), and its JSON-LD dateModified comes from the same data, never the build date.
// Run after `npm run build:ccair` (reads ./public if a Hugo build exists, else static/): node --test tests/guide-checked-date.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = fs.existsSync(path.join(ROOT, 'public/ccair/pathways/index.html')) ? path.join(ROOT, 'public') : path.join(ROOT, 'static');
const data = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'static/ccair/data', f), 'utf8'));
const P = data('pathways.json'), S = data('students.json'), O = data('outcomes.json');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const verifiedIso = (() => { const [m, y] = S.verified.split(' '); return `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}`; })();

const load = (rel) => new JSDOM(fs.readFileSync(path.join(BASE, rel, 'index.html'), 'utf8')).window.document;
const ldNodes = (doc) => [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => JSON.parse(s.textContent)['@graph'] || []);

function check(rel, iso, modified) {
  const doc = load(rel);
  const lines = [...doc.querySelectorAll('main#main time')].filter((t) => /sources last checked/i.test(t.parentElement.textContent) && t.getAttribute('datetime') === iso);
  assert.ok(lines.length >= 1, `${rel}: no "Sources last checked" <time datetime="${iso}"> in main`);
  const nodes = ldNodes(doc).filter((n) => ['WebPage', 'Article'].includes(n['@type']));
  assert.ok(nodes.length >= 1, `${rel}: no WebPage/Article JSON-LD`);
  for (const n of nodes) assert.equal(n.dateModified, modified, `${rel}: ${n['@type']}.dateModified`);
}

const roles = P.roles.map((r) => r.slug);
test('pathway data has an ISO updated date and 14 roles', () => {
  assert.match(P.updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(roles.length, 14);
});
for (const slug of roles) test(`pathways/${slug}: last-checked line and dateModified match pathways.json updated`, () => check(`ccair/pathways/${slug}`, P.updated, P.updated));

for (const p of S.pages) test(`students/${p.slug || '(hub)'}: last-checked line matches students.json verified`, () => {
  check(`ccair/students${p.slug ? '/' + p.slug : ''}`, verifiedIso, S.updated);
  assert.ok(S.updated.startsWith(verifiedIso), 'students.json updated and verified should fall in the same month');
});
test('students/outcomes: last-checked line and dateModified match outcomes.json updated', () => check('ccair/students/outcomes', O.updated, O.updated));
