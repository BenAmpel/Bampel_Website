// Sitemap completeness for Pathway Finder and student guide pages (scripts/check-sitemap.mjs). Fixture tests run on a
// tiny temporary site; the last test runs the check on the real build in ./public (or BREADCRUMB_SITE):
//   node --test tests/sitemap-completeness.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSitemap } from '../scripts/check-sitemap.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOINDEX = '<meta name="robots" content="noindex, follow">';
const sitemap = (urls) => `<?xml version="1.0"?>\n<urlset>${urls.map(([u, d]) => `<url><loc>https://bampel.com${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}</url>`).join('')}</urlset>`;
const run = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-'));
  try {
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    }
    return checkSitemap(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const GOOD = {
  'ccair/pathways/index.html': '<h1>x</h1>',
  'ccair/students/index.html': '<h1>x</h1>',
  'ccair/students/print/checklist/index.html': `<head>${NOINDEX}</head>`,
  'ccair/sitemap.xml': sitemap([['/ccair/pathways/', '2026-11-01'], ['/ccair/students/', '2026-11-02'], ['/ccair/', '2026-11-02']]),
};

test('complete sitemap passes; noindex page may be absent', () => {
  const r = run(GOOD);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.noindex, ['/ccair/students/print/checklist/']);
});

test('an indexable built page missing from the sitemap fails', () => {
  const r = run({ ...GOOD, 'ccair/students/skills/index.html': '<h1>x</h1>' });
  assert.deepEqual(r.problems.map((p) => p.url), ['/ccair/students/skills/']);
});

test('a sitemap URL with no built page fails', () => {
  const r = run({ ...GOOD, 'ccair/sitemap.xml': sitemap([['/ccair/pathways/', '2026-11-01'], ['/ccair/students/', '2026-11-02'], ['/ccair/pathways/ghost/', '2026-11-02']]) });
  assert.deepEqual(r.problems.map((p) => p.url), ['/ccair/pathways/ghost/']);
});

test('a missing or malformed lastmod fails', () => {
  const r = run({ ...GOOD, 'ccair/sitemap.xml': sitemap([['/ccair/pathways/', null], ['/ccair/students/', '11/02/2026']]) });
  assert.equal(r.problems.length, 2);
});

test('a noindex page listed in the sitemap fails', () => {
  const r = run({ ...GOOD, 'ccair/sitemap.xml': sitemap([['/ccair/pathways/', '2026-11-01'], ['/ccair/students/', '2026-11-02'], ['/ccair/students/print/checklist/', '2026-11-02']]) });
  assert.deepEqual(r.problems.map((p) => p.url), ['/ccair/students/print/checklist/']);
});

test('real build: every indexable Pathway Finder and student page is in the sitemap with a lastmod', (t) => {
  const site = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
  if (!fs.existsSync(path.join(site, 'ccair/pathways/index.html'))) return t.skip(`no build in ${site}`);
  const r = checkSitemap(site);
  assert.ok(r.built >= 20 && r.listed >= 20, `only ${r.built} built and ${r.listed} listed`);
  assert.deepEqual(r.problems, []);
});
