// Links on the five public lab pages (/lab/, /lab/analysis/, /lab/guide/, /lab/support/, /lab/signin/), read from the built
// HTML with no network: every in-page href="#..." has a matching id on the page, every internal href and src (relative,
// root path or https://bampel.com/...) resolves to a built file, and every path#fragment link names an id on its target.
// Run after a build: node --test tests/lab-links.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// Skipped with a message when there is no build folder. External links are not fetched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));
const PAGES = ['lab', 'lab/analysis', 'lab/guide', 'lab/support', 'lab/signin', 'lab/codebook', 'lab/codebook/games'];
const ORIGIN = /^https?:\/\/(www\.)?bampel\.com/i;
const built = fs.existsSync(path.join(SITE, 'lab/index.html'));
const opts = built ? {} : { skip: `no built site at ${SITE}; run the Hugo build first` };

const fileFor = (rel) => {
  const p = path.join(SITE, rel);
  if (!p.startsWith(SITE)) return null;
  if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  const idx = path.join(p, 'index.html');
  return fs.existsSync(idx) ? idx : null;
};
const docs = new Map();
const docOf = (file) => {
  if (!docs.has(file)) docs.set(file, new JSDOM(fs.readFileSync(file, 'utf8')).window.document);
  return docs.get(file);
};
const hasId = (doc, id) => [...doc.querySelectorAll('[id], a[name]')].some((e) => e.id === id || e.getAttribute('name') === id);
const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function check(page) {
  const file = fileFor(page);
  if (!file) return { problems: [`${page}: page not built`], anchors: 0, links: 0 };
  const doc = docOf(file);
  const problems = [];
  let anchors = 0;
  let links = 0;
  for (const el of doc.querySelectorAll('[href], [src]')) {
    let url = (el.getAttribute('href') ?? el.getAttribute('src')).trim();
    if (!url || /^(mailto:|tel:|javascript:|data:|blob:)/i.test(url)) continue;
    if (ORIGIN.test(url)) url = url.replace(ORIGIN, '') || '/';
    else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) continue;
    const hash = url.indexOf('#');
    const frag = hash < 0 ? '' : dec(url.slice(hash + 1));
    const target = url.slice(0, hash < 0 ? undefined : hash).split('?')[0];
    let targetFile = file;
    if (target) {
      links++;
      targetFile = fileFor(dec(target.startsWith('/') ? target : path.posix.join(`/${page}/`, target)));
      if (!targetFile) { problems.push(`${page}: ${url} -> no built file`); continue; }
    }
    if (frag) {
      anchors++;
      if (targetFile.endsWith('.html') && !hasId(docOf(targetFile), frag)) problems.push(`${page}: ${url} -> no id "${frag}"`);
    }
  }
  return { problems, anchors, links };
}

for (const page of PAGES) {
  test(`/${page}/ in-page anchors and internal links all resolve`, opts, () => {
    const r = check(page);
    assert.ok(r.anchors + r.links > 0, 'no links found; is the page empty?');
    assert.deepEqual(r.problems, []);
  });
}
