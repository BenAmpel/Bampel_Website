// Private lab paths stay out of search, checked on the BUILT site (tests/lab/noindex.test.mjs checks the sources):
// /lab/signin/, /lab/account/, /lab/admin/ and /lab/s/ must each carry noindex (robots meta in the built HTML, or the
// X-Robots-Tag header rule in netlify.toml, which also covers everything under the path), and none of them may appear in
// any sitemap the build wrote (every sitemap*.xml under the build folder, including /sitemap.xml and /lab/sitemap.xml).
// The four public lab pages must NOT be noindexed. Run after a build: node --test tests/lab-noindex-built.test.mjs
// (reads ./public, or the folder in BREADCRUMB_SITE). Skipped with a message when there is no build folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { headersFor, productionRules } from '../scripts/lab/headers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
const built = fs.existsSync(path.join(SITE, 'lab/index.html'));
const opts = built ? {} : { skip: `no built site at ${SITE}; run the Hugo build first` };
const PRIVATE = ['signin', 'account', 'admin', 's'].map((p) => `/lab/${p}/`);
const PUBLIC = ['/lab/', '/lab/analysis/', '/lab/guide/', '/lab/support/', '/lab/codebook/', '/lab/codebook/games/'];
const rules = productionRules();

const robotsTokens = (urlPath) => {
  const file = path.join(SITE, urlPath, 'index.html');
  if (!fs.existsSync(file)) return null;
  const tags = [...fs.readFileSync(file, 'utf8').matchAll(/<meta\s[^>]*>/gi)].map((m) => m[0]).filter((t) => /name\s*=\s*["']?robots["']?/i.test(t));
  return tags.flatMap((t) => (((t.match(/content\s*=\s*["']([^"']*)["']/i) || [])[1]) || '').toLowerCase().split(',').map((s) => s.trim()));
};
const headerNoindex = (urlPath) => /noindex/i.test(headersFor(rules, urlPath)['X-Robots-Tag'] || '');
const noindexed = (urlPath) => (robotsTokens(urlPath) || []).includes('noindex') || headerNoindex(urlPath);

const sitemaps = (dir = SITE) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return sitemaps(p);
  return /^sitemap.*\.xml$/i.test(e.name) ? [p] : [];
});
const locsOf = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
const urlPathOf = (u) => u.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].toLowerCase();
const isPrivate = (u) => PRIVATE.some((p) => (urlPathOf(u) + '/').startsWith(p));

for (const p of PRIVATE) {
  test(`${p} is built and carries noindex (robots meta or X-Robots-Tag header rule)`, opts, () => {
    assert(fs.existsSync(path.join(SITE, p, 'index.html')), `${p} not built`);
    assert(noindexed(p), `${p}: no noindex in the built HTML and no X-Robots-Tag noindex rule in netlify.toml`);
  });
  test(`${p}anything (subtree) is covered by an X-Robots-Tag noindex header rule`, opts, () => {
    assert(headerNoindex(`${p}anything`), `${p}*: no X-Robots-Tag noindex header rule in netlify.toml`);
  });
}

test('no sitemap the build wrote lists a private lab path', opts, () => {
  const files = sitemaps();
  for (const need of ['sitemap.xml', 'lab/sitemap.xml']) assert(files.some((f) => f.endsWith(need)), `${need} not built`);
  for (const f of files) {
    for (const u of locsOf(f)) assert(!isPrivate(u), `${path.relative(SITE, f)} lists the private path ${u}`);
  }
});

test('the four public lab pages are not noindexed', opts, () => {
  for (const p of PUBLIC) {
    assert(fs.existsSync(path.join(SITE, p, 'index.html')), `${p} not built`);
    assert(!(robotsTokens(p) || []).includes('noindex'), `${p}: robots meta has noindex`);
    assert(!headerNoindex(p), `${p}: matched by an X-Robots-Tag noindex header rule`);
  }
});

test('self-check: the helpers catch a missing rule and a listed private path', opts, () => {
  assert(!/noindex/i.test(headersFor([], '/lab/signin/')['X-Robots-Tag'] || ''), 'empty rules give no noindex');
  assert(isPrivate('https://bampel.com/lab/s/some-study'), 'a /lab/s/ URL counts as private');
  assert(!isPrivate('https://bampel.com/lab/support/'), '/lab/support/ is not private');
  assert(!isPrivate('https://bampel.com/lab/sitemap.xml'), '/lab/sitemap.xml is not private');
});
