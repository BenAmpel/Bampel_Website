// In-page anchor check (scripts/check-anchors.mjs): a link with a #fragment must point at an element with that id (or an
// <a name>) on the same page or on the other built page it names. Fixture tests run on a tiny temporary site; the last
// test runs the check on the real build in ./public (or the folder in BREADCRUMB_SITE), so run it after the Hugo build:
//   node --test tests/anchor-check.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAnchors } from '../scripts/check-anchors.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function site(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchors-'));
  for (const [rel, html] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), html);
  }
  return dir;
}
const run = (files) => {
  const dir = site(files);
  try { return checkAnchors(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const GOOD = {
  'ccair/pathways/index.html': '<main id=main><a href="#main">skip</a><a href="#">top</a><a href="#ref-1">1</a><p id="ref-1">x</p>'
    + '<a href="/ccair/students/#first-month">s</a><a href="https://bampel.com/ccair/students/#named">n</a><a href="https://example.org/#nope">ext</a></main>',
  'ccair/students/index.html': '<h2 id="first-month">First</h2><a name="named"></a><a href="../pathways/#ref-1">back</a>',
};

test('good anchors pass', () => {
  const r = run(GOOD);
  assert.equal(r.problems.length, 0, JSON.stringify(r.problems));
  assert.equal(r.checked, 5);
});

test('a same-page anchor with no matching id fails', () => {
  const r = run({ ...GOOD, 'ccair/students/index.html': GOOD['ccair/students/index.html'] + '<a href="#gone">x</a>' });
  assert.deepEqual(r.problems.map((p) => [p.page, p.id]), [['ccair/students/index.html', 'gone']]);
});

test('an anchor on another built page with no matching id fails', () => {
  const r = run({ ...GOOD, 'ccair/pathways/index.html': GOOD['ccair/pathways/index.html'] + '<a href="/ccair/students/#missing">x</a>' });
  assert.deepEqual(r.problems.map((p) => [p.page, p.target, p.id]), [['ccair/pathways/index.html', 'ccair/students/index.html', 'missing']]);
});

test('ids inside scripts and comments do not count', () => {
  const r = run({ 'ccair/students/index.html': '<script>var s="<div id=\\"x\\">"</script><!-- <p id="y"> --><a href="#x">a</a><a href="#y">b</a>' });
  assert.equal(r.problems.length, 2);
});

test('pages outside the checked sections are not scanned', () => {
  const r = run({ ...GOOD, 'other/index.html': '<a href="#nope">x</a>' });
  assert.equal(r.problems.length, 0);
});

test('the CCAIR Behavioral Lab pages are scanned by default', () => {
  const r = run({ 'lab/guide/index.html': '<a href="#gone">x</a>' });
  assert.deepEqual(r.problems.map((p) => [p.page, p.id]), [['lab/guide/index.html', 'gone']]);
});

test('real build: every fragment link on the Pathway Finder, student and lab pages has a target', (t) => {
  const site = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
  if (!fs.existsSync(path.join(site, 'ccair/pathways/index.html'))) return t.skip(`no build in ${site}`);
  const r = checkAnchors(site);
  assert.ok(r.pages >= 20 && r.checked >= 100, `only ${r.pages} pages and ${r.checked} fragment links found`);
  assert.ok(fs.existsSync(path.join(site, 'lab/guide/index.html')), 'the lab guide is missing from the build');
  assert.deepEqual(r.problems, []);
});
