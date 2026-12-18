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

const startTags = html => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').match(/<[a-z][^>]*>/gi) || [];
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
