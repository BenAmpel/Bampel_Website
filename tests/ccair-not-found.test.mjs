// The CCAIR not-found page for unknown /ccair/ addresses (scripts/build-ccair.js, writeNotFoundShell).
// Run after the build: node --test tests/ccair-not-found.test.mjs
// Reads public/ccair/404.html when a Hugo build exists (and then also checks that the asset files and section links
// exist in public/), else static/ccair/404.html. Also checks the netlify.toml rule and the app's route matcher.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
// ci.yml names each test file, so the in-app route change tests (canonical, og:url, not-found head) run from here.
import './ccair-route-address.test.mjs';
// Back and forward restoring the scroll position, the same way.
import './ccair-back-scroll.test.mjs';
// Links with a #fragment landing on their target, the same way.
import './ccair-fragment-links.test.mjs';
// Data files that stall or fail: the time limit, the second try and the "Try again" button.
import './ccair-data-retry.test.mjs';
// The view shown when a page component throws.
import './ccair-crash-view.test.mjs';
// The fallback reading-progress bar (browsers without scroll timelines). Same reason.
import './ccair-progress-bar.test.mjs';
// One bad record in a data file.
import './ccair-bad-records.test.mjs';
// Publications page accessibility, reduced motion, the static shells and the structured data, the same way.
import './ccair-publications-a11y.test.mjs';
import './ccair-reduced-motion.test.mjs';
import './ccair-static-shells.test.mjs';
import './ccair-structured-data.test.mjs';
// The research map: buttons only when it can act on them, a second try for its script, the reduced-motion setting.
import './ccair-research-map.test.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasBuild = fs.existsSync(path.join(ROOT, 'public/ccair/404.html'));
const file = hasBuild ? path.join(ROOT, 'public/ccair/404.html') : path.join(ROOT, 'static/ccair/404.html');
const doc = () => new JSDOM(fs.readFileSync(file, 'utf8')).window.document;
const SECTIONS = ['/ccair/', '/ccair/research/', '/ccair/publications/', '/ccair/people/', '/ccair/resources/', '/ccair/materials/', '/ccair/about/', '/ccair/contact/'];

test('the shell has one h1, main-content, a skip link, noindex and a CCAIR title', () => {
  const d = doc();
  assert.equal(d.querySelectorAll('h1').length, 1);
  assert.ok(d.querySelector('main#main-content'));
  assert.ok(d.querySelector('a.skip[href="#main-content"]'));
  assert.match(d.querySelector('meta[name="robots"]').getAttribute('content'), /noindex/);
  assert.match(d.title, /CCAIR/);
  assert.match(d.title, /not found/i);
  assert.equal(d.querySelector('link[rel="canonical"]'), null);
  assert.equal(d.querySelector('meta[property="og:url"]'), null);
});

test('the shell loads the app and carries no inline style attributes', () => {
  const d = doc();
  assert.ok(d.querySelector('script[src^="/ccair/dist/ccair"]'));
  assert.ok(d.querySelector('script[src^="/ccair/assets/boot"]'));
  assert.ok(d.querySelector('link[rel="stylesheet"][href^="/ccair/assets/ccair"]'));
  assert.equal(d.querySelectorAll('[style]').length, 0);
});

test('the shell links to every main CCAIR section', () => {
  const hrefs = [...doc().querySelectorAll('main a[href]')].map((a) => a.getAttribute('href'));
  for (const s of SECTIONS) assert.ok(hrefs.includes(s), `missing link to ${s}`);
});

test('built: section links and hashed assets resolve to files in public/', { skip: !hasBuild && 'no Hugo build' }, () => {
  const d = doc();
  const exists = (u) => fs.existsSync(path.join(ROOT, 'public', u.replace(/^\//, '').split(/[?#]/)[0].replace(/\/$/, '/index.html') || 'index.html'));
  for (const s of SECTIONS) assert.ok(exists(s), `${s} is not built`);
  const refs = [...d.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map((e) => e.getAttribute('src') || e.getAttribute('href'));
  assert.ok(refs.some((r) => /ccair\.[0-9a-f]{10}\.css/.test(r)), 'css is not fingerprinted');
  assert.ok(refs.some((r) => /ccair\.[0-9a-f]{10}\.js/.test(r)), 'app script is not fingerprinted');
  assert.ok(refs.some((r) => /boot\.[0-9a-f]{10}\.js/.test(r)), 'boot script is not fingerprinted');
  for (const r of refs.filter((u) => u.startsWith('/'))) assert.ok(exists(r), `${r} is missing`);
});

// netlify.toml: parse the [[redirects]] tables in file order.
function redirects() {
  const out = [];
  let cur = null;
  for (const raw of fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8').split('\n')) {
    const line = raw.trim();
    if (/^\[\[/.test(line)) { cur = /^\[\[redirects\]\]$/.test(line) ? {} : null; if (cur) out.push(cur); continue; }
    if (/^\[/.test(line)) { cur = null; continue; }
    const m = cur && /^(\w+)\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (m) cur[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

test('netlify.toml serves /ccair/404.html with status 404, not forced, after every other /ccair rule', () => {
  const all = redirects();
  const idx = all.map((r, i) => (r.from === '/ccair/*' ? i : -1)).filter((i) => i >= 0);
  assert.equal(idx.length, 1, 'exactly one /ccair/* rule');
  const rule = all[idx[0]];
  assert.equal(rule.to, '/ccair/404.html');
  assert.equal(rule.status, '404');
  assert.notEqual(rule.force, 'true');
  all.forEach((r, i) => { if (i !== idx[0] && /^\/ccair(\/|$)/.test(r.from || '')) assert.ok(i < idx[0], `${r.from} comes after the /ccair/* rule`); });
  assert.ok(all.some((r) => r.from === '/care/*' && r.to === '/ccair/:splat' && r.status === '301'), 'the /care/ redirect is still there');
});

test('the app shows the not-found view for unknown /ccair/ addresses only', () => {
  const src = fs.readFileSync(path.join(ROOT, 'static/ccair/ccair-app.jsx'), 'utf8');
  const valid = /^const VALID_PAGES = .*;$/m.exec(src)[0];
  const fn = /^function pageFromPath\(pathname\) \{[\s\S]*?^\}/m.exec(src)[0];
  const pageFromPath = vm.runInNewContext(`${valid}\n${fn}\npageFromPath`, { window: { location: { pathname: '/ccair/' } } });
  for (const p of ['/ccair', '/ccair/', '/ccair/index.html']) assert.equal(pageFromPath(p), 'home', p);
  for (const p of ['research', 'publications', 'people', 'resources', 'materials', 'about', 'contact']) {
    assert.equal(pageFromPath(`/ccair/${p}/`), p);
    assert.equal(pageFromPath(`/ccair/${p}/index.html`), p);
  }
  for (const p of ['/ccair/nonexistent-xyz/', '/ccair/home/', '/ccair/people/nobody/', '/ccair/x/y/z', '/ccair/students/']) assert.equal(pageFromPath(p), 'notfound', p);
});
