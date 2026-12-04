// The publications filter must be usable by keyboard and screen reader.
// Run: node --test tests/ccair-publications-a11y.test.mjs
// Reads the PublicationsPage source in static/ccair/ccair-pages.jsx and checks that the result count lives in a
// polite status region that is outside the data gate (so it is in the page before the text changes), that the
// search field has a label, and that the type buttons expose aria-pressed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pages = fs.readFileSync(path.join(ROOT, 'static/ccair/ccair-pages.jsx'), 'utf8');
const comps = fs.readFileSync(path.join(ROOT, 'static/ccair/ccair-components.jsx'), 'utf8');
const start = pages.indexOf('function PublicationsPage()');
const fn = pages.slice(start, pages.indexOf('\nfunction PeoplePage()'));

test('result count is a polite status region mounted before the data gate', () => {
  const m = fn.match(/<p className="sr-only" role="status" aria-live="polite"[^>]*>/);
  assert.ok(m, 'status region present');
  assert.ok(fn.indexOf(m[0]) < fn.indexOf('<DataSection'), 'region sits outside DataSection');
});

test('search field has a label and type buttons expose aria-pressed', () => {
  assert.match(fn, /<label className="search">\s*<span className="sr-only">Search publications<\/span>/);
  assert.match(comps, /function SegmentedControl[\s\S]*?<button[^>]*aria-pressed=\{value === o\.value\}/);
});
