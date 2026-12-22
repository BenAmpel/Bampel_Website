// Sitemap completeness for the Pathway Finder and student guide pages (public/ccair/sitemap.xml).
// Rules: every built index.html under ccair/pathways and ccair/students that is not noindex must be listed;
// every listed URL under those paths must have a built page; every listed URL needs a lastmod in YYYY-MM-DD.
// A page left out on purpose carries <meta name="robots" content="noindex...">: today the student outcomes page
// (until data arrives) and the two printable one-pagers under students/print/.
//   node scripts/check-sitemap.mjs [public]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SECTIONS = ['ccair/pathways', 'ccair/students'];
const SITE = /^https?:\/\/(www\.)?bampel\.com/i;
const NOINDEX = /<meta\b[^>]*\bname=["']robots["'][^>]*\bcontent=["'][^"']*noindex/i;
const NOINDEX_REV = /<meta\b[^>]*\bcontent=["'][^"']*noindex[^"']*["'][^>]*\bname=["']robots["']/i;

function* pages(dir, rel) {
  const abs = path.join(dir, rel);
  if (!fs.existsSync(abs)) return;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.isDirectory()) yield* pages(dir, `${rel}/${e.name}`);
    else if (e.name === 'index.html') yield `${rel}/index.html`;
  }
}

export function checkSitemap(dir) {
  const problems = [];
  const xmlPath = path.join(dir, 'ccair/sitemap.xml');
  if (!fs.existsSync(xmlPath)) return { problems: [{ problem: 'ccair/sitemap.xml is missing' }], built: 0, listed: 0, noindex: [] };
  const xml = fs.readFileSync(xmlPath, 'utf8');
  const listed = new Map();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = (m[1].match(/<loc>([^<]*)<\/loc>/) || [])[1];
    if (!loc) continue;
    const url = loc.replace(SITE, '');
    if (SECTIONS.some((s) => url.startsWith(`/${s}/`))) listed.set(url, (m[1].match(/<lastmod>([^<]*)<\/lastmod>/) || [])[1]);
  }
  const built = new Map(); // url path -> noindex?
  for (const s of SECTIONS) for (const rel of pages(dir, s)) {
    const html = fs.readFileSync(path.join(dir, rel), 'utf8');
    built.set(`/${rel.replace(/index\.html$/, '')}`, NOINDEX.test(html) || NOINDEX_REV.test(html));
  }
  for (const [url, noindex] of built) {
    if (!noindex && !listed.has(url)) problems.push({ url, problem: 'indexable page is not in ccair/sitemap.xml' });
    if (noindex && listed.has(url)) problems.push({ url, problem: 'noindex page is listed in ccair/sitemap.xml' });
  }
  for (const [url, lastmod] of listed) {
    if (!built.has(url)) problems.push({ url, problem: 'sitemap URL has no built page' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod || '') || Number.isNaN(Date.parse(lastmod))) problems.push({ url, problem: `lastmod is not YYYY-MM-DD: ${lastmod}` });
  }
  return { problems, built: built.size, listed: listed.size, noindex: [...built].filter(([, n]) => n).map(([u]) => u) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = checkSitemap(path.resolve(process.argv[2] || 'public'));
  console.log('Sitemap check: %d built pages, %d listed, %d noindex (%s)', r.built, r.listed, r.noindex.length, r.noindex.join(', '));
  for (const p of r.problems) console.error('  %s: %s', p.url || '', p.problem);
  process.exit(r.problems.length ? 1 : 0);
}
