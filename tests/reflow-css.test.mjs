// Guards the 320 px reflow and text-spacing fixes (WCAG 1.4.10, 1.4.12).
// Run: node --test tests/reflow-css.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('auto-fit grids cannot be wider than a 320 px viewport', () => {
  for (const f of ['assets/css/widgets/trending-research.css', 'assets/css/widgets/paper-diff.css']) {
    const css = read(f);
    assert.doesNotMatch(css, /minmax\(\d+px,\s*1fr\)/, `${f} has a fixed minmax minimum`);
    assert.match(css, /minmax\(min\(\d+px, 100%\), 1fr\)/, f);
  }
});

test('reflow.css wraps the publications filter rows and is loaded from the head', () => {
  const css = read('assets/css/reflow.css');
  assert.match(css, /\.pub-filter \.pub-filter-actions[\s\S]*flex-wrap:\s*wrap/);
  assert.match(css, /\.rf-year\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(read('layouts/partials/custom_head.html'), /hooks\/reflow\.html/);
  assert.match(read('layouts/partials/hooks/reflow.html'), /css\/reflow\.css/);
});
