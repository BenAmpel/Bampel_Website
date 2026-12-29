// Site search (the magnifier dialog) finds the site's own main pages. Runs against the built /index.json with the
// vendored Fuse and the options read from assets/js/wowchemy-search.js. CI runs it through the import in
// tests/keyboard-a11y.test.mjs. Alone: node --test tests/search-index.test.mjs (reads ./public, or KEYBOARD_A11Y_SITE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.resolve(process.env.KEYBOARD_A11Y_SITE || path.join(ROOT, 'public'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const MAIN = ['/', '/research/', '/research/voice-phishing/', '/publications/', '/teaching/', '/cv/', '/ccair/',
  '/lab/', '/ccair/pathways/', '/ccair/students/', '/post/retracted-papers-ai-check/', '/watchlight/', '/privacy/'];
// What a visitor types for each page.
const FIRST = {
  Home: '/', 'Benjamin M. Ampel': '/', Research: '/research/', 'voice phishing': '/research/voice-phishing/',
  vishing: '/research/voice-phishing/', Publications: '/publications/', teaching: '/teaching/', CV: '/cv/',
  CCAIR: '/ccair/', lab: '/lab/', 'Behavioral Lab': '/lab/', 'pathway finder': '/ccair/pathways/',
  'student guide': '/ccair/students/', Watchlight: '/watchlight/', ' privacy ': '/privacy/',
};

async function search() {
  const { pinNamedPages } = await import('../assets/js/search-pin.mjs');
  const index = JSON.parse(read(SITE, 'index.json'));
  const source = read(ROOT, 'assets/js/wowchemy-search.js');
  assert.match(source, /pinNamedPages\(query, fuse\.search\(query\), pages\)/, 'the search dialog applies the page rules');
  const literal = source.match(/let fuseOptions = (\{[\s\S]*?\n\});/)[1];
  const options = new Function('search_config', `return ${literal};`)({ threshold: 0.3, minLength: 1 });
  const version = fs.readdirSync(path.join(ROOT, 'static/vendor/fuse'))[0];
  const Fuse = createRequire(import.meta.url)(path.join(ROOT, 'static/vendor/fuse', version, 'fuse.min.js'));
  const fuse = new Fuse(index, options);
  const pages = index.filter((item) => item.names);
  return { index, pages, run: (q) => pinNamedPages(q, fuse.search(q), pages).map((r) => r.item) };
}

test('search index: each main page is there with the title and description the built page carries', async () => {
  const { pages } = await search();
  assert.deepEqual(pages.map((p) => p.relpermalink).sort(), [...MAIN].sort());
  for (const page of pages) {
    const html = read(SITE, page.relpermalink, 'index.html');
    const d = new JSDOM(html).window.document;
    const meta = d.querySelector('meta[name="description"]').getAttribute('content');
    assert.ok(!d.querySelector('meta[name="robots"][content*="noindex"]'), `${page.relpermalink} is noindex`);
    // Hugo pages add the site name to <title>; the static pages' <title> is used whole.
    assert.ok(d.title === page.title || d.title.startsWith(`${page.title} |`), `${page.relpermalink}: "${page.title}" vs <title> "${d.title}"`);
    // The theme cuts a long meta description short and ends it with an ellipsis.
    if (meta.endsWith('…')) assert.ok(page.summary.startsWith(meta.slice(0, -1).trim()), `${page.relpermalink}: description`);
    else assert.equal(page.summary, meta, `${page.relpermalink}: description`);
    for (const name of page.names) {
      assert.ok(html.toLowerCase().includes(name.toLowerCase()), `${page.relpermalink} does not say "${name}"`);
    }
  }
});

test('search: a page name puts that page first', async () => {
  const { run } = await search();
  for (const [query, url] of Object.entries(FIRST)) assert.equal(run(query)[0]?.relpermalink, url, `"${query}"`);
});

test('search: paper titles and author names still lead with papers, without stray page rows', async () => {
  const { index, run } = await search();
  for (const paper of index.filter((i) => i.section.endsWith('_publication'))) {
    const found = run(paper.title);
    assert.equal(found[0]?.relpermalink, paper.relpermalink, paper.title);
    assert.deepEqual(found.filter((i) => i.names), [], paper.title);
  }
  for (const author of ['Samtani', 'Hsinchun Chen']) {
    assert.deepEqual(run(author).filter((i) => i.names), [], author);
  }
  assert.equal(run('qzxvbnm').length, 0);
});
