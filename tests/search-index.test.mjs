// Site search (the magnifier dialog) finds the site's own main pages, and a venue's papers by its name. Runs against
// the built /index.json with the vendored Fuse and the options read from assets/js/wowchemy-search.js. CI runs it
// through the import in tests/keyboard-a11y.test.mjs. Alone: node --test tests/search-index.test.mjs (reads ./public,
// or KEYBOARD_A11Y_SITE).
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
  assert.match(source, /pinNamedPages\(query, fuse\.search\(query\), rows\)/, 'the search dialog applies the page and venue rules');
  assert.match(source, /rows = search_index;/, 'the rules see every row');
  const literal = source.match(/let fuseOptions = (\{[\s\S]*?\n\});/)[1];
  const options = new Function('search_config', `return ${literal};`)({ threshold: 0.3, minLength: 1 });
  const version = fs.readdirSync(path.join(ROOT, 'static/vendor/fuse'))[0];
  const Fuse = createRequire(import.meta.url)(path.join(ROOT, 'static/vendor/fuse', version, 'fuse.min.js'));
  const fuse = new Fuse(index, options);
  const pages = index.filter((item) => item.names);
  return { index, pages, run: (q) => pinNamedPages(q, fuse.search(q), index).map((r) => r.item) };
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

// The built papers of these catalog venues, newest first (the order the venue rule promises).
function papersOf(index, ...venues) {
  const catalog = JSON.parse(read(ROOT, 'static/data/publications.json'));
  const urls = new Set(catalog.filter((p) => venues.includes(p.venue)).map((p) => p.url));
  return index.filter((i) => urls.has(i.relpermalink))
    .sort((a, b) => b.date - a.date || a.title.localeCompare(b.title)).map((i) => i.relpermalink);
}

test('search: a venue name or short form puts exactly that venue\'s papers first, newest first', async () => {
  const { index, run } = await search();
  const lead = (query, ...venues) => {
    const expected = papersOf(index, ...venues);
    assert.ok(expected.length, `no built paper in ${venues}`);
    assert.deepEqual(run(query).slice(0, expected.length).map((i) => i.relpermalink), expected, `"${query}"`);
  };
  // Every venue label in the catalog, as typed there. WDS and INFORMS WDS papers state the same workshop.
  const labels = new Set(JSON.parse(read(ROOT, 'static/data/publications.json')).map((p) => p.venue));
  // A catalog entry can land before its page is built; such a venue is skipped.
  for (const label of labels) {
    const venues = label.endsWith('WDS') ? ['WDS', 'INFORMS WDS'] : [label];
    if (papersOf(index, ...venues).length) lead(label, ...venues);
  }
  lead('MISQ', 'MIS Quarterly');
  lead('  mis   quarterly ', 'MIS Quarterly');
  lead('Management Information Systems Quarterly', 'MIS Quarterly');
  lead('JMIS', 'Journal of Management Information Systems');
  lead('DTRAP', 'Digital Threats: Research and Practice');
  lead('International Conference on Information Systems', 'ICIS');
  lead('Hawaii International Conference on System Sciences', 'HICSS');
  lead('ISI', 'IEEE ISI');
  lead('IEEE International Conference on Intelligence and Security Informatics', 'IEEE ISI');
});

test('search: a paper carries its catalog venue, no name belongs to two venues, and none is displayed text', async () => {
  const { index } = await search();
  const papers = index.filter((i) => i.section.endsWith('_publication'));
  const catalog = new Map(JSON.parse(read(ROOT, 'static/data/publications.json')).map((p) => [p.url, p.venue]));
  const groups = new Map();
  for (const paper of papers) {
    assert.ok(Array.isArray(paper.venues), `${paper.relpermalink}: venues`);
    const venue = catalog.get(paper.relpermalink); // none for a page the catalog has not caught up with
    if (venue) assert.ok(paper.venues.includes(venue), `${paper.relpermalink}: catalog venue`);
    assert.ok(!paper.names, paper.relpermalink);
    for (const name of paper.venues) {
      const key = name.toLowerCase();
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key).add(JSON.stringify(paper.venues));
    }
  }
  for (const [name, lists] of groups) assert.equal(lists.size, 1, `"${name}" names more than one venue`);
  // Odd strings in the front matter that are not venue names.
  for (const odd of ['1', 'treo', 'hmisa']) assert.ok(!groups.has(odd), odd);
});
