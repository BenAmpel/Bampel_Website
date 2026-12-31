// The researcher pages (/lab/guide/, /lab/analysis/, /lab/support/) print without site chrome: each links print.css with media="print",
// and print.css hides the header, footer and buttons, forces black on white, wraps code blocks and keeps headings with
// the text that follows them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const read = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const css = read('../static/lab/assets/print.css');

for (const page of ['guide', 'analysis', 'support', 'codebook', 'codebook/games', 'timing']) {
  const html = read(`../static/lab/${page}/index.html`);
  assert.match(html, /<link rel="stylesheet" href="\/lab\/assets\/print\.css" media="print">/, `${page}: print.css linked for print only`);
  assert.equal((html.match(/<h1[ >]/g) || []).length, 1, `${page}: one h1`);
  assert.match(html, /<main[^>]*id="main"/, `${page}: main#main`);
  assert.match(html, /class="skip" href="#main"/, `${page}: skip link`);
}
assert.match(css, /\.skip, \.labbar, \.labfoot, \.cta[^{]*\{ display: none !important/, 'chrome hidden in print');
assert.match(css, /background: #fff !important; color: #000 !important/, 'black on white');
assert.match(css, /h1, h2, h3, summary \{ break-after: avoid/, 'headings kept with next block');
assert.match(css, /pre, \.page pre \{[^}]*white-space: pre-wrap/, 'code blocks wrap');
assert.match(css, /a\[href\^="http"\]::after \{ content: " \(" attr\(href\) "\)"/, 'external URLs shown');
assert.match(css, /table, tr, pre/, 'tables, rows and code blocks stay whole');

// Every page that links print.css prints with a light color scheme, not only the timing self-check.
assert.match(css, /^:root \{ color-scheme: light !important; \}/m, 'no dark page margins');

// Analysis starters: the script links print as text with their addresses; .cta stays hidden everywhere else.
assert.match(css, /^\.page \.cta:has\(> a\[download\]\) \{ display: block !important;/m, 'analysis: script links printed');
assert.match(css, /a\.btn\[download\]::after \{ content: ": https:\/\/bampel\.com" attr\(href\); \}/, 'analysis: script addresses printed');
assert.match(read('../static/lab/analysis/index.html'), /<div class="cta"><a class="btn" href="\/lab\/analysis\/starter\.R" download>/, 'analysis: starter links');

// The timing self-check: the download button is not printed, so its heading and note are left out with it.
assert.match(css, /^\.screen-only \{ display: none !important; \}/m, 'screen-only hidden in print');
const timing = read('../static/lab/timing/index.html');
assert.match(timing, /<h2 class="screen-only">Save the results<\/h2>/, 'timing: download heading left out of print');
assert.match(timing, /<p class="note screen-only">/, 'timing: download note left out of print');

// Phone pass (2026-12-06): stand-alone links in the lab bar and the guide's contents list keep a 24 px target (WCAG 2.5.8).
const pages = read('../static/lab/assets/pages.css');
assert.match(pages, /\.labbar nav a \{ display: inline-block; min-height: 24px/, 'nav links at least 24 px tall');
assert.match(pages, /\.toc li a \{ display: inline-block; min-height: 24px/, 'contents links at least 24 px tall');
// The lab landing page (2026-12-26): its scroll-driven animations must be off in print, or the sections below the hero print blank.
const landing = read('../static/lab/assets/landing.css').split('@media print {')[1] || '';
assert.match(landing, /\.stage \.shot, \.band \.row, \.specs > \*, \.facts > \*, \.trace-art \{ animation: none !important/, 'landing: nothing waits for a scroll in print');
console.log('ok lab-print-css');
