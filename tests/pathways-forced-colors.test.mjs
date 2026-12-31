// Windows high contrast: selected quiz answers, pressed filter chips, bar fills and the current student guide must
// have a forced-colors rule, because background color and box-shadow alone vanish there.
// Run: node --test tests/pathways-forced-colors.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL('../static/ccair/assets/' + rel, import.meta.url), 'utf8');
const block = (css) => (css.match(/@media \(forced-colors: active\) \{[\s\S]*?\n\}/g) || []).join('\n');

test('pathways.css marks selection and bar fills in forced colors', () => {
  const b = block(read('pathways/pathways.css'));
  for (const sel of ['.chip[aria-pressed="true"]', '.ans.picked', '.bars .b i']) assert.ok(b.includes(sel), sel);
  assert.match(b, /Highlight/);
});

test('students.css marks the current guide in forced colors', () => {
  assert.ok(block(read('students/students.css')).includes('aria-current="page"'));
});
