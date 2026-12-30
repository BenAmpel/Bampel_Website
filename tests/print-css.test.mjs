// Printing and save-as-PDF: /publications/ printed blank pages (scroll-reveal left off-screen cards at opacity 0),
// pale dark-theme text and the skip link on every sheet. CI runs this through the import in tests/keyboard-a11y.test.mjs.
// Run alone: node --test tests/print-css.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the scroll reveal, which hides what has not been scrolled to, never applies on paper', () => {
  const css = read('assets/css/prestige-polish.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const gate = css.slice(0, css.indexOf('@supports (animation-timeline: view())'));
  assert.match(gate.slice(gate.lastIndexOf('@media')), /^@media screen and \(prefers-reduced-motion: no-preference\)/);
});

test('the print sheet loads for print only', () => {
  assert.match(read('layouts/partials/custom_head.html'), /hooks\/print\.html/);
  const hook = read('layouts/partials/hooks/print.html');
  assert.match(hook, /css\/print\.css/);
  const link = hook.match(/<link[^>]*>/)[0];
  assert.match(link, /media="print"/);
  assert.doesNotMatch(link, /data-swap/, 'css-swap.js would apply it to the screen');
});

test('paper gets black on white, no screen-only controls, open course lists, and only on the pages it was made for', () => {
  const css = read('assets/css/print.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /background: transparent !important;\s*color: #000 !important;/);
  assert.match(css, /\.skip-link,[\s\S]*?display: none !important/);
  assert.match(css, /details\.spoiler:not\(\[open\]\)::details-content\s*\{\s*content-visibility: visible/);
  // Every selector but @page is limited to pages holding the publication list, an article or the teaching figures, so
  // home, /research/ and the CV page (which has its own rules in custom.scss) are not restyled.
  const inner = css.slice(css.indexOf('{') + 1, css.lastIndexOf('}')).replace(/@page\s*\{[^}]*\}/, '');
  const rules = [...inner.matchAll(/([^{}]+)\{[^}]*\}/g)].map((m) => m[1].trim());
  assert.ok(rules.length >= 6);
  for (const selector of rules) {
    // Split the selector list on commas outside brackets.
    let depth = 0;
    const parts = [''];
    for (const ch of selector) {
      depth += ch === '(' ? 1 : ch === ')' ? -1 : 0;
      if (ch === ',' && !depth) parts.push('');
      else parts[parts.length - 1] += ch;
    }
    for (const part of parts) {
      assert.match(part, /:has\(:is\(#pub-filter, \.article-container, \.teach-outcomes\)\)/, part.trim());
    }
  }
});
