// Writes the readable codebook pages from the Markdown codebooks, which stay the one source:
//   static/lab/CODEBOOK.md        -> static/lab/codebook/index.html
//   static/lab/CODEBOOK-GAMES.md  -> static/lab/codebook/games/index.html
// After editing either .md file, run `node scripts/lab/codebook-pages.mjs` and commit the pages
// (tests/lab/codebook-pages.test.mjs fails until you do). Also update their lastmod in static/lab/sitemap.xml.
// No dependencies. It reads only the Markdown the codebooks use (h1 to h3, paragraphs, "- " lists, pipe tables, `code`,
// **bold**, *italic*, links) and stops on anything else, so a new construct cannot be rendered wrongly without notice.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'static', 'lab');

export const PAGES = [
  {
    source: 'CODEBOOK.md', out: 'codebook/index.html', path: '/lab/codebook/', title: 'Lab export codebook',
    description: 'What each column means in the CSV files you download from the CCAIR Behavioral Lab: trials, surveys, raw events, and the measures of each study type.',
  },
  {
    source: 'CODEBOOK-GAMES.md', out: 'codebook/games/index.html', path: '/lab/codebook/games/', title: 'Economic games codebook',
    description: 'What each column means in the trials, groups, payments, and Prolific bonus CSV files from economic game studies in the CCAIR Behavioral Lab.',
  },
];
const PAGE_OF = new Map(PAGES.map(p => [p.source, p.path]));

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function href(url) {
  const [file, frag] = url.split('#');
  if (PAGE_OF.has(file)) return PAGE_OF.get(file) + (frag ? '#' + frag : '');
  if (/^(https:\/\/|\/|#)/.test(url)) return url;
  throw new Error(`link to ${url}: add it to PAGES or use a full address`);
}

// Code spans are set aside first, so that * and [ inside them stay as written.
function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]*)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  if (s.includes('`')) throw new Error(`unclosed backtick: ${text}`);
  s = esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${href(url)}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  if (s.includes('*')) throw new Error(`unmatched asterisk: ${text}`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const code = `<code>${esc(codes[i])}</code>`;
    // The games codebook names the other file in code: link it, with the text unchanged.
    return PAGE_OF.has(codes[i]) ? `<a href="${PAGE_OF.get(codes[i])}">${code}</a>` : code;
  });
}

// A | ends a cell unless it is written \| or sits inside a code span.
export function cells(line) {
  const out = [];
  let cell = '', code = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && line[i + 1] === '|') { cell += '|'; i++; continue; }
    if (c === '`') code = !code;
    if (c === '|' && !code) { out.push(cell.trim()); cell = ''; } else cell += c;
  }
  out.push(cell.trim());
  if (out.length < 3 || out[0] !== '' || out[out.length - 1] !== '') throw new Error(`table row must start and end with |: ${line}`);
  return out.slice(1, -1);
}

export const slug = s => s.toLowerCase().replace(/[`*]/g, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/ /g, '-');

export function parse(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (!line.trim()) continue;
    if ((m = line.match(/^(#{1,3}) (.+)$/))) blocks.push({ type: 'heading', level: m[1].length, text: m[2].trim() });
    else if (line.startsWith('- ')) {
      const items = [];
      for (; lines[i]?.startsWith('- '); i++) items.push(lines[i].slice(2).trim());
      i--;
      blocks.push({ type: 'list', items });
    } else if (line.startsWith('|')) {
      const rows = [];
      for (; lines[i]?.startsWith('|'); i++) rows.push(cells(lines[i].trimEnd()));
      i--;
      const [head, rule, ...body] = rows;
      if (!rule || !rule.every(c => /^-{3,}$/.test(c))) throw new Error(`table needs a |---| line under its header: ${line}`);
      for (const r of body) if (r.length !== head.length) throw new Error(`table row has ${r.length} cells, header has ${head.length}: ${r.join(' | ')}`);
      blocks.push({ type: 'table', head, body });
    } else {
      if (/^(\s|#|>|```|~~~|<|\d+\. |[*+] |!\[|---)/.test(line)) throw new Error(`Markdown this script does not render: ${line}`);
      const text = [line.trim()];
      while (lines[i + 1]?.trim() && !/^(#|\||- |>|```|\s|\d+\. )/.test(lines[i + 1])) text.push(lines[++i].trim());
      blocks.push({ type: 'paragraph', text: text.join(' ') });
    }
  }
  return blocks;
}

function body(md) {
  const blocks = parse(md);
  const seen = new Set(['main']);
  const unique = base => { let id = base, n = 1; while (seen.has(id)) id = `${base}-${++n}`; seen.add(id); return id; };
  const headings = blocks.filter(b => b.type === 'heading');
  if (headings.filter(h => h.level === 1).length !== 1 || blocks[0].level !== 1) throw new Error('a codebook starts with its one # heading');
  for (const h of headings) h.id = unique(slug(h.text));
  const plain = s => s.replace(/[`*]/g, '');
  const tablesUnder = new Map();
  let section = headings[0];
  const html = [];
  const toc = () => {
    const links = headings.filter(h => h.level === 2).map(h => `<li><a href="#${h.id}">${inline(h.text)}</a></li>`);
    return `<nav class="toc" aria-label="On this page"><strong>On this page</strong><ol>\n${links.join('\n')}\n</ol></nav>`;
  };
  let listed = false;
  for (const b of blocks) {
    if (b.type === 'heading') {
      if (b.level === 2 && !listed) { html.push(toc()); listed = true; }
      section = b;
      html.push(`<h${b.level} id="${b.id}">${inline(b.text)}</h${b.level}>`);
    } else if (b.type === 'paragraph') html.push(`<p>${inline(b.text)}</p>`);
    else if (b.type === 'list') html.push(`<ul>\n${b.items.map(t => `<li>${inline(t)}</li>`).join('\n')}\n</ul>`);
    else {
      const n = (tablesUnder.get(section) || 0) + 1;
      tablesUnder.set(section, n);
      const label = `Table${n > 1 ? ' ' + n : ''}: ${plain(section.text)}`;
      const head = b.head.map(c => `<th scope="col">${inline(c)}</th>`).join('');
      const rows = b.body.map(r => `<tr><th scope="row">${inline(r[0])}</th>${r.slice(1).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`);
      html.push(`<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(label)}"><table class="cols-${b.head.length}"><thead><tr>${head}</tr></thead><tbody>\n${rows.join('\n')}\n</tbody></table></div>`);
    }
  }
  return { h1: plain(headings[0].text), html: html.join('\n') };
}

export function render(page, md) {
  const { h1, html } = body(md);
  const url = 'https://bampel.com' + page.path;
  const title = `${page.title} | CCAIR Behavioral Lab`;
  const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
  const crumbs = [['Home', 'https://bampel.com/'], ['CCAIR Behavioral Lab', 'https://bampel.com/lab/'], [h1, url]];
  const card = 'Benjamin M. Ampel, Assistant Professor of Computer Information Systems, Georgia State University. bampel.com';
  return `<!doctype html>
<!-- Generated from static/lab/${page.source} by scripts/lab/codebook-pages.mjs. Edit the .md file, not this page. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" href="/lab/assets/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" type="image/png" sizes="32x32" href="/lab/assets/brand/favicon-32.png">
<link rel="apple-touch-icon" href="/lab/assets/brand/touch-icon-180.png">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b1630" media="(prefers-color-scheme: dark)">
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="CCAIR, Center for CyberAI Research">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://bampel.com/media/sharing-card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${card}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image:alt" content="${card}">
<script type="application/ld+json">${json({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) })}</script>
<script type="application/ld+json">${json({ '@context': 'https://schema.org', '@type': 'WebPage', '@id': url + '#webpage', url, name: title, description: page.description, isPartOf: { '@id': 'https://bampel.com/lab/#webpage' } })}</script>
<link rel="preload" href="/ccair/assets/fonts/lato-300.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/ccair/assets/fonts/lato-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/ccair/assets/fonts/lato-700.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/lab/assets/study.css">
<link rel="stylesheet" href="/lab/engine/admin.css">
<link rel="stylesheet" href="/lab/assets/pages.css">
<link rel="stylesheet" href="/lab/assets/print.css" media="print">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="labbar"><div class="inner"><a class="brand wordmark" href="/lab/"><b>CCAIR Behavioral Lab</b><small>Georgia State University · J. Mack Robinson College of Business</small></a><span class="lockup-slot" data-official-lockup></span><nav aria-label="Lab pages"><a href="/lab/guide/">Researcher guide</a><a href="/lab/support/">Support</a><a href="/lab/signin/">Sign in</a></nav></div></header>
<main class="wrap wide page codebook" id="main" tabindex="-1">
<div class="card">
${html}
</div>
</main>
<footer class="labfoot"><p>CCAIR Behavioral Lab, Georgia State University. <a href="/lab/">Back to the lab page</a>.</p></footer>
</body>
</html>
`;
}

export const build = page => render(page, readFileSync(join(LAB, page.source), 'utf8'));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const page of PAGES) {
    const file = join(LAB, page.out);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, build(page));
    console.log(`wrote static/lab/${page.out}`);
  }
}
