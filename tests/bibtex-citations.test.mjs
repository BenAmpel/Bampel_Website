// BibTeX in the "Cite this" box on publication pages (layouts/shortcodes/publication_extras.html).
// Run after a build: node --test tests/bibtex-citations.test.mjs   (reads ./public, or the folder in BREADCRUMB_SITE)
// CI runs it through the import in academic-seo.test.mjs. Every entry carries the authors, year, volume, number, pages and
// DOI that the APA line on the same page shows, with LaTeX specials escaped in the text fields and left alone in doi.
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
    return [{ name: `${section}/${e.name}`, section, apa, copy, bib: code.textContent }];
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
