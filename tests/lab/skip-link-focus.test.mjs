// Every lab shell page (public pages, signed-in account, signed-out admin) has exactly one skip link to #main,
// and <main id="main"> is focusable with tabindex="-1" so activating the link moves focus into it in every browser.
// Reads the static HTML; no browser, no build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'static', 'lab');
const SHELLS = ['index.html', '404.html', 'guide/index.html', 'analysis/index.html', 'support/index.html', 'signin/index.html',
  'timing/index.html', 'account/index.html', 'admin/index.html'];

// Start tags in document order; comments and script/style bodies are skipped (same scanner as page-structure.test.mjs).
const startTags = html => {
  const out = [];
  const re = /<!--[\s\S]*?-->|<[a-z][^>]*>/gi;
  for (let m; (m = re.exec(html));) {
    if (m[0].startsWith('<!--')) continue;
    out.push(m[0]);
    const raw = m[0].match(/^<(script|style)\b/i);
    if (raw) { const end = html.toLowerCase().indexOf(`</${raw[1].toLowerCase()}`, re.lastIndex); re.lastIndex = end < 0 ? html.length : end; }
  }
  return out;
};
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i')); return m ? m[1] : null; };

function check(html, name) {
  const tags = startTags(html);
  const bad = [];
  const mains = tags.filter(t => /^<main\b/i.test(t));
  if (mains.length !== 1) bad.push(`${name}: expected one <main>, found ${mains.length}`);
  else {
    if (attr(mains[0], 'id') !== 'main') bad.push(`${name}: <main> has no id="main"`);
    if (attr(mains[0], 'tabindex') !== '-1') bad.push(`${name}: <main id="main"> needs tabindex="-1"`);
  }
  const skips = tags.filter(t => /^<a\b/i.test(t) && attr(t, 'href') === '#main');
  if (skips.length !== 1) bad.push(`${name}: expected one skip link to #main, found ${skips.length}`);
  return bad;
}

const problems = SHELLS.flatMap(f => check(readFileSync(join(ROOT, f), 'utf8'), f));
assert.deepEqual(problems, []);

// The checker catches each defect it is meant to.
const ok = '<a class="skip" href="#main">Skip</a><main id="main" tabindex="-1"><h1>A</h1></main>';
assert.deepEqual(check(ok, 'ok'), []);
assert.match(check(ok.replace(' tabindex="-1"', ''), 'x')[0], /tabindex/);
assert.match(check(ok.replace('href="#main"', 'href="#top"'), 'x')[0], /skip link/);
assert.match(check(ok + '<a href="#main">again</a>', 'x')[0], /found 2/);
console.log(`ok: ${SHELLS.length} lab shells`);
