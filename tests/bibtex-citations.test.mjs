// BibTeX in the "Cite this" box on publication pages (layouts/shortcodes/publication_extras.html), and the labels of the
// links on those pages (header buttons and "Artifacts" chips).
// Run after a build: node --test tests/bibtex-citations.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// CI runs it through the import in academic-seo.test.mjs. Every entry carries the authors, year, volume, number, pages and
// DOI that the APA line on the same page shows, with LaTeX specials escaped in the text fields and left alone in doi.
// The citation_* meta tags and the ScholarlyArticle JSON-LD (layouts/partials/hooks/academic_seo.html), which Google
// Scholar and Zotero read, carry the same venue, year, volume, issue and pages as that line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.BREADCRUMB_SITE || path.join(ROOT, 'public'));

const pages = ['journal_publication', 'conference_publication', 'workshop_publication'].flatMap((section) =>
  fs.readdirSync(path.join(SITE, section), { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const file = path.join(SITE, section, e.name, 'index.html');
    if (!fs.existsSync(file)) return [];
    const doc = new JSDOM(fs.readFileSync(file, 'utf8')).window.document;
    const code = doc.querySelector('.pub-bibtex code');
    if (!code) return [];
    const apa = doc.querySelector('.pub-citation-text').textContent.replace(/^\s*APA\s+/, '').trim();
    const copy = decodeURIComponent(doc.querySelector('.pub-copy[data-copy-label="BibTeX"]').dataset.copyText);
    const attr = (label) => decodeURIComponent(doc.querySelector(`.pub-copy[data-copy-label="${label}"]`).dataset.copyText);
    const metas = [...doc.querySelectorAll('meta[name^="citation_"]')].map((m) => [m.getAttribute('name'), m.getAttribute('content')]);
    const article = [...doc.querySelectorAll('script[type="application/ld+json"]')]
      .flatMap((s) => [].concat(JSON.parse(s.textContent))).find((d) => d['@type'] === 'ScholarlyArticle');
    return [{ name: `${section}/${e.name}`, section, apa, apaCopy: attr('APA'), chicago: attr('Chicago'), copy, bib: code.textContent, metas, article }];
  }));

// The template writes one "  field={value}" per line. Braces inside a value must balance.
function parse(bib) {
  const lines = bib.split('\n');
  const head = lines.shift().match(/^@(article|inproceedings|misc)\{([a-z0-9]+),$/);
  assert.ok(head, 'entry line');
  assert.equal(lines.pop(), '}', 'closing line');
  const fields = {};
  lines.forEach((line, i) => {
    const m = line.match(/^ {2}([a-z]+)=\{(.*)\}(,?)$/);
    assert.ok(m, `field line: ${line}`);
    assert.equal(m[3], i < lines.length - 1 ? ',' : '', `comma: ${line}`);
    assert.ok(!(m[1] in fields), `repeated field ${m[1]}`);
    let depth = 0;
    for (const c of m[2].replace(/\\./g, '')) {
      depth += c === '{' ? 1 : c === '}' ? -1 : 0;
      assert.ok(depth >= 0, `braces: ${line}`);
    }
    assert.equal(depth, 0, `braces: ${line}`);
    fields[m[1]] = m[2];
  });
  return { type: head[1], fields };
}

test('BibTeX: every publication page has an entry, and Copy BibTeX copies the text shown', () => {
  assert.ok(pages.length > 40, `only ${pages.length} entries in ${SITE}; run the Hugo build first`);
  for (const p of pages) assert.equal(p.copy, p.bib, p.name);
});

test('BibTeX: fields are escaped, trimmed and agree with the APA line', () => {
  for (const p of pages) {
    const { type, fields } = parse(p.bib);
    for (const [name, value] of Object.entries(fields)) {
      assert.equal(value, value.trim(), `${p.name}: space around ${name}`);
      if (name !== 'doi') assert.doesNotMatch(value, /(?<!\\)[&%$#_]/, `${p.name}: unescaped character in ${name}`);
    }

    const [, byline, year] = p.apa.match(/^(.*?) \((\d{4})\)\. /);
    assert.equal(fields.year, year, `${p.name}: year`);
    // "Surname, I.", "Surname, Jr., Given": the surname BibTeX reads is the part before the first comma.
    const names = fields.author.split(' and ');
    for (const n of names) assert.match(n, /^[^,]+(, (Jr\.|Sr\.|II|III|IV))?, [^,]+$/, `${p.name}: author form "${n}"`);
    const apaSurnames = [...byline.matchAll(/(?:^|, |& )([^,&]+?), (?=\p{Lu}\.)/gu)].map((m) => m[1]);
    assert.deepEqual(names.map((n) => n.split(', ')[0]), apaSurnames, `${p.name}: surnames`);

    const doi = p.apa.match(/https:\/\/doi\.org\/(\S+)$/);
    if (doi) assert.equal(fields.doi, doi[1], `${p.name}: doi`);

    if (type === 'article') {
      const m = p.apa.match(/, (\d+)(?:\((\d+)\))?(?:, ((?:Article )?\d+(?:–\d+)?))?\.(?: https:\S+)?$/);
      const [, volume, number, pages_] = m || [];
      assert.equal(fields.volume, volume, `${p.name}: volume`);
      assert.equal(fields.number, number, `${p.name}: number`);
      assert.equal(fields.pages, pages_?.replace('–', '--'), `${p.name}: pages`);
    }
  }
});

test('BibTeX: suffixes, article numbers and acronyms', () => {
  const entry = (slug) => parse(pages.find((p) => p.name.endsWith(`/${slug}`)).bib).fields;
  assert.match(entry('attack-link-jmis').author, / and Nunamaker, Jr\., Jay F\.$/);
  assert.equal(entry('phish-dtrap').pages, 'Article 7');
  assert.match(entry('mitre-attandck-isi-2023').title, /the \{MITRE\} \{ATT\\&CK\} Framework/);
});

test('citation_* meta tags and JSON-LD agree with the APA line', () => {
  for (const p of pages) {
    for (const [name, content] of p.metas) assert.ok(content?.trim(), `${p.name}: empty ${name}`);
    const meta = Object.fromEntries(p.metas);
    const journal = p.section === 'journal_publication';
    const body = p.apa.replace(/ https?:\/\/\S+$/, '');
    const [locator = '', volume, issue, pages_] = (journal && body.match(/, (\d+)(?:\((\d+)\))?(?:, ((?:Article )?\d+(?:–\d+)?))?(?=\.$)/)) || [];
    const [first, last] = pages_?.startsWith('Article') ? [pages_] : (pages_?.split('–') ?? []);

    assert.equal(meta.citation_volume, volume, `${p.name}: citation_volume`);
    assert.equal(meta.citation_issue, issue, `${p.name}: citation_issue`);
    assert.equal(meta.citation_firstpage, first, `${p.name}: citation_firstpage`);
    assert.equal(meta.citation_lastpage, last, `${p.name}: citation_lastpage`);
    assert.equal(meta.citation_publication_date.slice(0, 4), p.apa.match(/\((\d{4})\)\. /)[1], `${p.name}: year`);

    const venue = journal ? meta.citation_journal_title : meta.citation_conference_title;
    const tail = `${venue}${locator}.`;
    assert.ok(body.endsWith(tail) && /[.?!]["”]? (In )?$/.test(body.slice(0, -tail.length)), `${p.name}: venue "${venue}" in "${body}"`);

    // JSON-LD: PublicationIssue > PublicationVolume > Periodical, each level only when the line has it.
    let part = p.article.isPartOf;
    if (issue) {
      assert.deepEqual([part['@type'], part.issueNumber], ['PublicationIssue', issue], `${p.name}: issue`);
      part = part.isPartOf;
    }
    if (volume) {
      assert.deepEqual([part['@type'], part.volumeNumber], ['PublicationVolume', volume], `${p.name}: volume`);
      part = part.isPartOf;
    }
    assert.equal(part.name, venue, `${p.name}: isPartOf name`);
    if (journal) assert.equal(part['@type'], 'Periodical', p.name);
    assert.equal(part.isPartOf, undefined, `${p.name}: nothing above the venue`);
    const range = first?.startsWith('Article') ? [undefined, undefined, first] : [first, last, undefined];
    assert.deepEqual([p.article.pageStart, p.article.pageEnd, p.article.pagination], range, `${p.name}: JSON-LD pages`);
    assert.equal(p.article.datePublished.slice(0, 4), meta.citation_publication_date.slice(0, 4), `${p.name}: JSON-LD year`);
  }
});

// ---------- Copy buttons and the research map's citations (assets/js/head-enhancements.js) ----------

const SCRIPT = fs.readFileSync(path.join(ROOT, 'assets/js/head-enhancements.js'), 'utf8');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs the site script in JSDOM with a clipboard that accepts or refuses, and records what was copied.
function site(body, { clipboard = 'ok', exec = false, url = 'https://bampel.com/research/' } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { url, runScripts: 'outside-only' });
  const w = dom.window;
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', {
    value: {
      writeText: (text) => {
        if (clipboard !== 'ok') return Promise.reject(new Error('refused'));
        copied.push(text);
        return Promise.resolve();
      },
    },
  });
  w.document.execCommand = () => {
    if (exec) copied.push(w.document.querySelector('textarea').value);
    return exec;
  };
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; // not in JSDOM
  w.eval(SCRIPT);
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  return { w, copied };
}

const TEXT = '@misc{a,\n  title={A & B}\n}';
const BUTTON = `<div><button data-copy-text="${encodeURIComponent(TEXT)}" data-copy-label="BibTeX">Copy BibTeX</button></div>`;

async function press(options) {
  const { w, copied } = site(BUTTON, options);
  const button = w.document.querySelector('button');
  button.focus();
  button.click();
  await wait(150);
  const status = w.document.querySelector('[role="status"]');
  return { w, copied, button, status: status ? status.textContent : '' };
}

test('copy: success is announced, the exact text is copied and focus stays on the button', async () => {
  for (const options of [{}, { clipboard: 'refused', exec: true }]) {
    const { w, copied, button, status } = await press(options);
    assert.deepEqual(copied, [TEXT]);
    assert.equal(button.textContent, 'Copied');
    assert.equal(status, 'BibTeX citation copied.');
    assert.equal(w.document.activeElement, button);
    w.close();
  }
});

test('copy: when the browser refuses, no "Copied"; the text is shown selected and Escape returns to the button', async () => {
  const { w, button, status } = await press({ clipboard: 'refused' });
  assert.equal(button.textContent, 'Copy BibTeX');
  assert.match(status, /^Could not copy\./);
  const field = w.document.querySelector('.copy-fallback textarea');
  assert.equal(field.value, TEXT);
  assert.equal(field.getAttribute('aria-label'), 'BibTeX citation');
  assert.equal(w.document.activeElement, field);
  assert.deepEqual([field.selectionStart, field.selectionEnd], [0, TEXT.length]);
  let escaped = 0; // the research map listens for Escape further up and would close its panel
  w.document.body.addEventListener('keydown', () => { escaped += 1; });
  field.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(escaped, 0);
  assert.equal(w.document.querySelector('.copy-fallback'), null);
  assert.equal(w.document.activeElement, button);
  w.close();
});

test('copy: a second click restarts the "Copied" timer', async () => {
  const { w, button } = await press();
  await wait(900);
  button.click();
  await wait(900); // past the first click's 1.5 s, inside the second's
  assert.equal(button.textContent, 'Copied');
  await wait(800);
  assert.equal(button.textContent, 'Copy BibTeX');
  w.close();
});

test('research map citations: BibTeX title, author and key agree with each paper page', () => {
  const { w } = site('');
  const nodes = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/data/dashboard_payload.json'), 'utf8')).impactGraph.nodes;
  const squash = (text) => text.replace(/\s+/g, ' ').trim();
  let matched = 0;
  for (const node of nodes) {
    const made = parse(w.buildCitationFormats({ title: node.name, authors: node.authors, year: node.year, venue: node.venue, type: node.type }).bibtex);
    const page = pages.map((p) => parse(p.bib)).find((p) => p.fields.title.toLowerCase() === squash(made.fields.title).toLowerCase());
    if (!page) continue; // the map's title differs from the page's
    matched += 1;
    assert.equal(made.type, page.type, node.name);
    assert.equal(made.fields.title, page.fields.title, node.name);
    assert.equal(made.fields.author, page.fields.author, node.name);
    assert.equal(made.fields.year, page.fields.year, node.name);
  }
  assert.ok(matched >= 40, `only ${matched} of ${nodes.length} map papers matched a page`);
  w.close();
});

test('research map citations: names, punctuation and escaping', () => {
  const { w } = site('');
  const made = w.buildCitationFormats({ title: 'Email & ATT&CK?', authors: ['Jay F. Nunamaker Jr.', 'Chi-Heng Yang'], year: 2025, venue: 'R&D', type: 'journal' });
  assert.equal(made.apa, 'Nunamaker, J. F., Jr., & Yang, C.-H. (2025). Email & ATT&CK? R&D.');
  assert.equal(made.chicago, 'Nunamaker, Jay F., Jr., and Chi-Heng Yang. 2025. "Email & ATT&CK?" R&D.');
  assert.equal(made.bibtex, '@article{nunamaker2025email,\n  title={Email \\& {ATT\\&CK}?},\n  author={Nunamaker, Jr., Jay F. and Yang, Chi-Heng},\n  journal={R\\&D},\n  year={2025}\n}');
  const slash = w.buildCitationFormats({ title: 'A\\B_c', authors: ['Chi Yang'], year: 2025 });
  assert.ok(slash.bibtex.includes('title={A\\textbackslash{}B\\_c}'), slash.bibtex);
  w.close();
});

test('list pages get no scraped citation buttons', () => {
  const { w } = site('<h2 class="article-title">A paper</h2><div class="btn-links"></div>', { url: 'https://bampel.com/journal_publication/' });
  assert.equal(w.document.querySelectorAll('[data-copy-text]').length, 0);
  w.close();
});

test('APA copy equals the line shown, and Chicago carries the same year, title and DOI, on every paper page', () => {
  for (const p of pages) {
    assert.equal(p.apaCopy, p.apa, p.name);
    const [, year] = p.apa.match(/\((\d{4})\)\. /);
    assert.ok(p.chicago.includes(` ${year}. "`), `${p.name}: Chicago year`);
    const title = p.chicago.match(/"(.+)"/)[1].replace(/\.$/, '');
    assert.ok(p.apa.includes(`(${year}). ${title}`), `${p.name}: Chicago title`);
    const doi = p.apa.match(/https:\/\/doi\.org\/(\S+)$/);
    if (doi) assert.ok(p.chicago.endsWith(`https://doi.org/${doi[1]}.`), `${p.name}: Chicago DOI`);
  }
});

test('header buttons and Artifacts chips give one address one label, and "PDF" means a PDF', () => {
  // The PDF test of layouts/partials/functions/is_pdf.html, restated so a change there has to be made on purpose.
  const isPdf = (url) => url.replace(/[?#].*$/, '').toLowerCase().endsWith('.pdf') || /\/pdf\/|viewcontent\.cgi|par\.nsf\.gov\/servlets\/purl\//.test(url);
  const problems = [];
  let chips = 0;
  for (const p of pages) {
    const doc = new JSDOM(fs.readFileSync(path.join(SITE, p.name, 'index.html'), 'utf8')).window.document;
    const links = (selector) => [...doc.querySelectorAll(selector)]
      .map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href') })).filter((l) => l.href !== '#');
    const header = links('.btn-links a.btn-page-header');
    const chip = links('.pub-artifacts a.pub-chip');
    chips += chip.length;
    for (const c of chip) {
      for (const h of header) {
        if (h.href === c.href && h.label !== c.label) problems.push(`${p.name}: "${h.label}" and "${c.label}" for ${c.href}`);
      }
    }
    for (const list of [header, chip]) {
      for (const l of list) {
        if (l.label === 'PDF' && !isPdf(l.href)) problems.push(`${p.name}: "PDF" for ${l.href}`);
        if (list.some((o) => o.label === l.label && o.href !== l.href)) problems.push(`${p.name}: two "${l.label}" links, ${l.href}`);
      }
    }
  }
  assert.ok(chips > 60, `only ${chips} chips found`);
  assert.deepEqual([...new Set(problems)], []);
});
