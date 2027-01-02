// Under prefers-reduced-motion: reduce the CCAIR pages must show every piece of content at once: no hidden
// pre-state for scroll reveals, no page, header or menu fade-in, and no entrance animation on the hero.
// Run: node --test tests/ccair-reduced-motion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(ROOT, 'static/ccair/assets/ccair.css'), 'utf8');
const open = css.indexOf('@media (prefers-reduced-motion: reduce) {');
assert.ok(open > 0, 'reduced-motion block present');
const block = css.slice(open, css.indexOf('\n}\n', open));
const rule = (sel) => { const m = block.match(new RegExp('(?:^|\\n)\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[1] : ''; };

test('reveals are fully visible and static, not a fade', () => {
  const r = rule('.motion-ok .reveal, .motion-ok .reveal:not(.is-in)');
  assert.match(r, /opacity:\s*1/);
  assert.match(r, /transform:\s*none/);
  assert.match(r, /transition:\s*none/);
  assert.doesNotMatch(block, /opacity 0\.15s/);
});

test('route change and menu do not fade in', () => {
  assert.match(rule('.page'), /animation:\s*none/);
  assert.match(rule('.sheet, .sheet-scrim'), /animation:\s*none/);
  assert.doesNotMatch(block, /animation:\s*fade/);
});

test('nav material changes at once on scroll', () => {
  assert.match(rule('.nav, .nav::before, .nav::after'), /transition:\s*none/);
});

test('page header and hero entrances are off', () => {
  assert.match(rule('.page-head > *, .hero-inner > *, .hero .stats, .hero-glow'), /animation:\s*none/);
});

test('the skip link appears without sliding', () => {
  assert.match(rule('.skip'), /transition:\s*none/);
});

test('scroll-linked hero drift is only defined for no-preference', () => {
  for (const name of ['glowDriftA', 'heroPhotoDrift']) {
    const at = css.indexOf('@keyframes ' + name);
    const before = css.lastIndexOf('@media', at);
    assert.match(css.slice(before, at), /prefers-reduced-motion: no-preference/, name);
  }
});
