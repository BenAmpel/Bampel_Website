// In-page anchor check for a built site. scripts/check-links.mjs strips #fragments, so it never notices a link such as
// href="#ref-7" or href="/ccair/students/skills/#compare-roles" whose target id is gone. This one looks at every link with
// a fragment on the Pathway Finder and student guide pages (public/ccair/pathways/** and public/ccair/students/**), finds
// the page the link points at (the same page, or another built page), and fails when that page has no element with
// id="x" (or <a name="x">).
//   node scripts/check-anchors.mjs [public] [section ...]      sections default to ccair/pathways ccair/students
// Skipped on purpose: href="#" alone. No JS-only fragment links exist in the built pages: the Pathway Finder's share
// links ("#r=..." in static/ccair/assets/pathways/pathways.js) are set by script at run time, never written as an href.
// Links to a page outside the build (another site) are not checked; a link to this site's page that is missing is
// scripts/check-links.mjs's job. Only pages are read, so a fragment on a non-HTML target is ignored.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = /^https?:\/\/(www\.)?bampel\.com/i;
const DEFAULT_SECTIONS = ['ccair/pathways', 'ccair/students'];

const strip = (html) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
const attrs = (html, tag, name) => {
  const out = [];
  const re = new RegExp(`<${tag}\\b[^>]*?\\s${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'gi');
  for (const m of html.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
};
const unescapeHtml = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");

export function idsOf(html) {
  const h = strip(html);
  const ids = new Set();
  for (const m of h.matchAll(/<[a-z][^>]*?\sid=(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi)) ids.add(unescapeHtml(m[1] ?? m[2] ?? m[3] ?? ''));
  for (const n of attrs(h, 'a', 'name')) ids.add(unescapeHtml(n));
  return ids;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

export function checkAnchors(root, sections = DEFAULT_SECTIONS) {
  root = path.resolve(root);
  const pageFile = (urlPath) => {
    const p = path.join(root, urlPath);
    if (!p.startsWith(root)) return null;
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    const idx = path.join(p, 'index.html');
    return fs.existsSync(idx) ? idx : null;
  };
  const cache = new Map();
  const idsFor = (file) => { if (!cache.has(file)) cache.set(file, idsOf(fs.readFileSync(file, 'utf8'))); return cache.get(file); };

  const pages = sections.flatMap((s) => walk(path.join(root, s)));
  const problems = [];
  let checked = 0;
  for (const page of pages) {
    const html = strip(fs.readFileSync(page, 'utf8'));
    const rel = path.relative(root, page);
    const dir = '/' + path.relative(root, path.dirname(page)).split(path.sep).join('/');
    for (const raw of attrs(html, 'a', 'href')) {
      let url = unescapeHtml(raw.trim());
      const hash = url.indexOf('#');
      if (hash < 0) continue;
      let frag = url.slice(hash + 1);
      url = url.slice(0, hash);
      if (!frag) continue;                                         // href="#" alone
      if (SITE.test(url)) url = url.replace(SITE, '') || '/';
      else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) continue;   // another site
      try { frag = decodeURIComponent(frag); } catch { /* keep as written */ }
      url = url.split('?')[0];
      let target;
      if (!url) target = page;
      else {
        let p; try { p = decodeURIComponent(url.startsWith('/') ? url : path.posix.join(dir, url)); } catch { p = url; }
        target = pageFile(p);
        if (!target || !target.endsWith('.html')) continue;       // missing page: check-links.mjs reports it
      }
      checked++;
      if (!idsFor(target).has(frag)) problems.push({ page: rel, href: raw, target: path.relative(root, target), id: frag });
    }
  }
  return { pages: pages.length, checked, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [rootArg, ...sec] = process.argv.slice(2);
  const root = path.resolve(rootArg || 'public');
  if (!fs.existsSync(root)) { console.error(`no build at ${root}`); process.exit(2); }
  const { pages, checked, problems } = checkAnchors(root, sec.length ? sec : DEFAULT_SECTIONS);
  console.log(`${pages} pages, ${checked} fragment links checked, ${problems.length} broken`);
  if (!pages) { console.error('no pages found in the sections; was the site built?'); process.exit(2); }
  for (const p of problems.slice(0, 50)) console.log(`  ${p.page}: href="${p.href}" -> no id "${p.id}" in ${p.target}`);
  process.exit(problems.length ? 1 : 0);
}
