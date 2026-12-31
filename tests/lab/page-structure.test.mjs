// Structure of every public CCAIR Behavioral Lab page, read from the static HTML (no browser, no build).
// Per page: one h1, <main id="main">, a skip link to an id that exists, no skipped heading levels, a non-empty title and
// meta description. Titles and descriptions are unique across the pages. Pages with the .labfoot footer link
// pages.css, which gives ".labfoot a" a 24 px minimum height. Survey, participant, study and admin pages are not checked.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'static', 'lab');
const PUBLIC = ['index.html', '404.html', 'guide/index.html', 'analysis/index.html', 'codebook/index.html', 'codebook/games/index.html', 'signin/index.html', 'support/index.html', 'timing/index.html'];
// Not public lab pages: signed-in settings, the admin app, the participant entry point and study pages.
const EXCLUDED = ['account/index.html', 'admin/index.html', 's/index.html', 'studies/'];

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i')); return m ? decode(m[2] ?? m[3]) : null; };
// Start tags in document order. Comments and the bodies of script and style elements are skipped, so markup inside them is ignored.
const tags = html => {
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
const metaDesc = html => tags(html).filter(t => /^<meta\b/i.test(t)).find(t => attr(t, 'name') === 'description');
const titleOf = html => decode((html.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]).trim();

// Check one page's HTML; returns a list of problems (empty when it passes).
function check(html, name) {
  const bad = [];
  const all = tags(html);
  const of = re => all.filter(t => re.test(t));
  const h = of(/^<h[1-6]\b/i).map(t => +t[2]);
  const h1s = h.filter(n => n === 1).length;
  if (h1s !== 1) bad.push(`${name}: expected one h1, found ${h1s}`);
  if (h.length && h[0] !== 1) bad.push(`${name}: first heading is h${h[0]}, not h1`);
  for (let i = 1; i < h.length; i++) if (h[i] > h[i - 1] + 1) bad.push(`${name}: heading jumps from h${h[i - 1]} to h${h[i]}`);
  const ids = all.map(t => attr(t, 'id')).filter(Boolean);
  const mains = of(/^<main\b/i);
  if (mains.length !== 1 || attr(mains[0], 'id') !== 'main') bad.push(`${name}: need exactly one <main id="main">`);
  const skips = of(/^<a\b/i).filter(t => attr(t, 'href') === '#main');
  if (!skips.length) bad.push(`${name}: no skip link to #main`);
  else if (!ids.includes('main')) bad.push(`${name}: skip link points at a missing id`);
  if (!titleOf(html)) bad.push(`${name}: empty or missing title`);
  const d = metaDesc(html);
  if (!d || !(attr(d, 'content') || '').trim()) bad.push(`${name}: empty or missing meta description`);
  return bad;
}

// The checker itself catches each defect.
const ok = '<html><head><title>T</title><meta name="description" content="D"></head><body><a class="skip" href="#main">Skip</a><main id="main"><h1>A</h1><h2>B</h2><h3>C</h3></main></body></html>';
assert.deepEqual(check(ok, 'sample'), [], 'sample passes');
for (const [label, html, re] of [
  ['skipped level', ok.replace('<h3>', '<h4>').replace('</h3>', '</h4>'), /jumps from h2 to h4/],
  ['two h1', ok.replace('<h2>B</h2>', '<h1>B</h1>'), /one h1/],
  ['no main id', ok.replace('<main id="main">', '<main>'), /main id="main"/],
  ['no skip link', ok.replace('href="#main"', 'href="#top"'), /no skip link/],
  ['no description', ok.replace(/<meta[^>]*>/, ''), /meta description/],
  ['empty title', ok.replace('<title>T</title>', '<title> </title>'), /title/],
]) assert.ok(check(html, 'sample').some(p => re.test(p)), `checker misses: ${label}`);

// Every static HTML page under static/lab is either checked here or listed as excluded, so a new page cannot slip by.
const files = [];
(function walk(d) { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (e.endsWith('.html')) files.push(relative(ROOT, p)); } })(ROOT);
for (const f of files) assert.ok(PUBLIC.includes(f) || EXCLUDED.some(x => f === x || (x.endsWith('/') && f.startsWith(x))), `${f}: add it to PUBLIC or EXCLUDED in page-structure.test.mjs`);

const css = readFileSync(join(ROOT, 'assets', 'pages.css'), 'utf8');
assert.ok((css.match(/\.labfoot a\s*\{[^}]*\}/g) || []).some(r => /min-height:\s*24px/.test(r)), 'pages.css gives .labfoot a a 24px min-height');

const seen = { title: new Map(), description: new Map() };
for (const f of PUBLIC) {
  const html = readFileSync(join(ROOT, f), 'utf8');
  const problems = check(html, f);
  assert.deepEqual(problems, [], problems.join('\n'));
  const vals = { title: titleOf(html), description: (attr(metaDesc(html), 'content') || '').trim() };
  for (const k of ['title', 'description']) {
    assert.ok(!seen[k].has(vals[k]), `${f}: ${k} repeats the one on ${seen[k].get(vals[k])}`);
    seen[k].set(vals[k], f);
  }
  if (/class="labfoot"/.test(html)) assert.match(html, /href="\/lab\/assets\/pages\.css"/, `${f}: .labfoot needs pages.css`);
}
