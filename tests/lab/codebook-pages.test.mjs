// The readable codebook pages (/lab/codebook/, /lab/codebook/games/) stay the same as static/lab/CODEBOOK*.md.
// Two checks: the committed page is exactly what the script makes now, and, read without the script's parser, every
// heading, paragraph, list item and table row of the .md is on the page, in order, with nothing extra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { PAGES, build, cells } from '../../scripts/lab/codebook-pages.mjs';

const lab = p => readFileSync(new URL(`../../static/lab/${p}`, import.meta.url), 'utf8');
const squash = s => s.replace(/\s+/g, ' ').trim();
// Markdown marks removed, leaving the words a reader sees. Text in `code` is kept as written.
const words = s => squash(s.split('`').map((part, i) => i % 2 ? part
  : part.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*/g, '')).join(''));

// Cuts the file at blank lines, then by what each line starts with.
function fromMarkdown(md) {
  const out = { headings: [], paragraphs: [], items: [], rows: [] };
  for (const chunk of md.split(/\n\s*\n/)) {
    const prose = [];
    for (const line of chunk.split('\n').filter(l => l.trim())) {
      if (/^#+ /.test(line)) out.headings.push(words(line.replace(/^#+ /, '')));
      else if (line.startsWith('- ')) out.items.push(words(line.slice(2)));
      else if (line.startsWith('|')) {
        if (!/^\|[-| ]+\|$/.test(line.trim())) out.rows.push(cells(line.trim()).map(words).join(' ¦ '));
      } else prose.push(line);
    }
    if (prose.length) out.paragraphs.push(words(prose.join(' ')));
  }
  return out;
}

function fromPage(html) {
  const card = new JSDOM(html).window.document.querySelector('main#main .card');
  const text = sel => [...card.querySelectorAll(sel)].map(el => squash(el.textContent));
  return {
    headings: text('h1, h2, h3'), paragraphs: text(':scope > p'), items: text(':scope > ul > li'),
    rows: [...card.querySelectorAll('tr')].map(tr => [...tr.children].map(c => squash(c.textContent)).join(' ¦ ')),
  };
}

for (const page of PAGES) {
  test(`${page.path} holds everything in ${page.source}`, t => {
    const want = fromMarkdown(lab(page.source)), got = fromPage(lab(page.out));
    for (const kind of Object.keys(want)) assert.deepEqual(got[kind], want[kind], `${page.path}: ${kind} differ from ${page.source}. Run: node scripts/lab/codebook-pages.mjs`);
    t.diagnostic(Object.entries(want).map(([k, v]) => `${k} ${v.length}`).join(', '));
  });

  test(`${page.path} is what the script makes from ${page.source} today`, () => {
    assert.ok(lab(page.out) === build(page), `static/lab/${page.out} is out of date. Run: node scripts/lab/codebook-pages.mjs`);
  });

  test(`${page.path}: contents list, ids and table headers`, () => {
    const doc = new JSDOM(lab(page.out)).window.document;
    const ids = [...doc.querySelectorAll('[id]')].map(e => e.id);
    assert.equal(new Set(ids).size, ids.length, 'ids are unique');
    assert.ok([...doc.querySelectorAll('main h1, main h2, main h3')].every(h => h.id), 'every heading has an id');
    assert.deepEqual([...doc.querySelectorAll('.toc a')].map(a => a.getAttribute('href')), [...doc.querySelectorAll('main h2')].map(h => '#' + h.id));
    for (const box of doc.querySelectorAll('.table-scroll')) {
      assert.equal(box.getAttribute('tabindex'), '0');
      assert.equal(box.getAttribute('role'), 'region');
      assert.ok(box.getAttribute('aria-label'));
    }
    const labels = [...doc.querySelectorAll('.table-scroll')].map(b => b.getAttribute('aria-label'));
    assert.equal(new Set(labels).size, labels.length, 'each table region has its own name');
    for (const table of doc.querySelectorAll('table')) {
      assert.ok([...table.querySelectorAll('thead th')].every(th => th.getAttribute('scope') === 'col' && th.textContent.trim()), 'column headers');
      assert.ok([...table.querySelectorAll('tbody tr')].every(tr => tr.firstElementChild.matches('th[scope="row"]')), 'row headers');
    }
    assert.ok(![...doc.querySelectorAll('a')].some(a => /CODEBOOK(-GAMES)?\.md$/.test(a.getAttribute('href'))), 'codebook links go to the pages');
  });
}
