// Weekly check of the external links on the Pathway Finder and student guide pages (built by `npm run build:ccair`).
// Run: `npm run check:external [dir ...]`. With no argument it reads static/ccair/pathways and static/ccair/students.
// Run by .github/workflows/external-links.yml, not by CI on pull requests: it needs the network and its result changes
// from day to day.
//
//   FAIL dead      final status 404 or 410
//   FAIL hijack    a redirect hop ends on a different registrable domain than the link (a lapsed domain or a hijacked
//                  link that now sends students somewhere else)
//   WARN unverified 401/403/429/5xx, timeouts, TLS or connection errors (many sites block scripts); printed, not failed
//   OK             2xx/3xx resolved on the same registrable domain
// Exit code 1 on any FAIL. With GITHUB_STEP_SUMMARY set, a markdown table is appended there too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const UA = 'bampel.com-linkcheck/1.0 (bot; +https://bampel.com)';
const OWN = 'bampel.com';
const TIMEOUT = 15000;
const CONCURRENCY = 6;
const MAX_HOPS = 8;

// Suffixes where the registrable domain is three labels (a small list, not the full Public Suffix List).
const TWO_PART_SUFFIXES = new Set([
  'co.uk', 'ac.uk', 'gov.uk', 'org.uk', 'ltd.uk', 'plc.uk', 'nhs.uk', 'police.uk', 'sch.uk',
  'com.au', 'gov.au', 'edu.au', 'org.au', 'net.au',
  'co.nz', 'govt.nz', 'ac.nz', 'org.nz',
  'co.jp', 'ac.jp', 'go.jp', 'or.jp',
  'co.in', 'ac.in', 'gov.in', 'nic.in',
  'com.sg', 'edu.sg', 'gov.sg',
  'co.za', 'ac.za', 'gov.za',
  'com.br', 'gov.br', 'edu.br',
  'com.cn', 'edu.cn', 'gov.cn',
  'co.kr', 'ac.kr', 'go.kr',
]);

// Known-legit cross-domain redirects, as "from-domain>to-domain" on registrable domains. Add one only after a real
// link shows up in a run and has been checked by hand. 
const ALLOWED_CROSS_DOMAIN = new Set([
  // LitNet-2020 dataset: the authors' old site 301s to their own GitHub repo (checked by hand 2026-12-03, in MDPI Electronics 9(5):800).
  'litnet.lt>github.com',
]);
// DOI resolvers exist to redirect to the publisher, so the first redirect is accepted (see checkUrl). A dead DOI still
// fails (404/410).
const RESOLVER_DOMAINS = new Set(['doi.org']);

/** Registrable domain (eTLD+1) of a host name: www.cs.example.edu -> example.edu, a.b.gov.uk -> b.gov.uk. */
export function registrableDomain(host) {
  const labels = String(host).toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const last2 = labels.slice(-2).join('.');
  return TWO_PART_SUFFIXES.has(last2) ? labels.slice(-3).join('.') : last2;
}

/** True when two URLs (or host names) belong to the same registrable domain, or the move is on the allowlist. */
export function sameSite(a, b) {
  const host = (x) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(x) ? new URL(x).hostname : x);
  const da = registrableDomain(host(a));
  const db = registrableDomain(host(b));
  return da === db || ALLOWED_CROSS_DOMAIN.has(`${da}>${db}`);
}

/** Collect absolute external http(s) hrefs from the HTML files under each dir: Map url -> Set(page paths). */
export function collectLinks(dirs, root) {
  const found = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html')) {
        const html = fs.readFileSync(p, 'utf8');
        for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
          const raw = (m[1] ?? m[2]).replace(/&amp;/g, '&').trim();
          if (!/^https?:\/\//i.test(raw)) continue;
          let u;
          try { u = new URL(raw); } catch { continue; }
          if (registrableDomain(u.hostname) === OWN) continue;
          u.hash = '';
          const key = u.href;
          if (!found.has(key)) found.set(key, new Set());
          found.get(key).add('/' + path.relative(root, p).split(path.sep).join('/'));
        }
      }
    }
  };
  for (const d of dirs) walk(d);
  return found;
}

async function request(url, method) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { method, redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8' } });
    if (method === 'GET') res.body?.cancel().catch(() => {});
    return res;
  } finally { clearTimeout(t); }
}

/** One hop: HEAD, then GET when HEAD is refused or says 404/410 (some sites, such as Kaggle, answer HEAD with a false 404).
 *  One retry on a network error, and on a 404/410 so that a single flaky answer never fails the run. */
async function hop(url) {
  let lastErr, lastRes;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let res = await request(url, 'HEAD');
      if ([403, 404, 405, 410, 501].includes(res.status)) res = await request(url, 'GET');
      if ((res.status === 404 || res.status === 410) && attempt === 0) { lastRes = res; await new Promise((r) => setTimeout(r, 1500)); continue; }
      return res;
    } catch (e) { lastErr = e; }
  }
  if (lastRes) return lastRes;
  throw lastErr;
}

const errText = (e) => (e?.name === 'AbortError' ? 'timeout' : `${e?.cause?.code || e?.cause?.message || e?.message || e}`);

/** Follow one URL by hand. Returns { kind: 'ok'|'dead'|'hijack'|'unverified', detail, final, hops }. */
export async function checkUrl(start) {
  let url = start;
  const trail = [];
  for (let i = 0; i <= MAX_HOPS; i++) {
    let res;
    try { res = await hop(url); } catch (e) { return { kind: 'unverified', detail: errText(e), final: url, trail }; }
    const s = res.status;
    if (s >= 300 && s < 400 && res.headers.get('location')) {
      let next;
      try { next = new URL(res.headers.get('location'), url).href; } catch { return { kind: 'unverified', detail: `bad Location after ${s}`, final: url, trail }; }
      trail.push(next);
      // A DOI resolver answering with a redirect is a live DOI: publishers block scripts, so do not follow it further.
      if (i === 0 && RESOLVER_DOMAINS.has(registrableDomain(new URL(start).hostname)) && /^https?:/i.test(next)) return { kind: 'ok', detail: `DOI resolves (HTTP ${s})`, final: next, trail };
      if (!/^https?:/i.test(next)) return { kind: 'hijack', detail: `redirects to ${next}`, final: next, trail };
      if (!sameSite(start, next)) return { kind: 'hijack', detail: `redirects to ${next}`, final: next, trail };
      url = next;
      continue;
    }
    if (s === 404 || s === 410) return { kind: 'dead', detail: `HTTP ${s}`, final: url, trail };
    if (s >= 200 && s < 400) return { kind: 'ok', detail: `HTTP ${s}`, final: url, trail };
    return { kind: 'unverified', detail: `HTTP ${s}`, final: url, trail };
  }
  return { kind: 'unverified', detail: `more than ${MAX_HOPS} redirects`, final: url, trail };
}

async function main() {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  const dirs = (args.length ? args : ['static/ccair/pathways', 'static/ccair/students']).map((d) => path.resolve(d));
  for (const d of dirs) {
    if (!fs.existsSync(d)) { console.error(`Missing ${d}. Run npm run build:ccair first.`); process.exit(2); }
  }
  const links = collectLinks(dirs, root);
  if (links.size === 0) { console.error('No external links found; the build output looks wrong.'); process.exit(2); }
  const urls = [...links.keys()];
  const results = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, async () => {
    while (next < urls.length) { const u = urls[next++]; results.set(u, await checkUrl(u)); }
  }));

  const by = (k) => urls.filter((u) => results.get(u).kind === k);
  const dead = by('dead'), hij = by('hijack'), unv = by('unverified');
  const pages = (u) => [...links.get(u)].sort().join(', ');
  const rows = [];
  const show = (label, list) => {
    for (const u of list) {
      const r = results.get(u);
      console.log(`${label} ${u}\n     ${r.detail}\n     used on: ${pages(u)}`);
      rows.push(`| ${label} | ${u} | ${r.detail} | ${pages(u)} |`);
    }
  };
  show('FAIL dead', dead);
  show('FAIL hijack', hij);
  show('WARN unverified', unv);
  const summary = `${urls.length} URLs, ${dead.length} dead, ${hij.length} off-domain redirects, ${unv.length} unverified`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [`## External link check`, '', summary, ''];
    if (rows.length) md.push('| Result | URL | Detail | Pages |', '| --- | --- | --- | --- |', ...rows, '');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  }
  process.exit(dead.length + hij.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
