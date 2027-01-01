// One bad record in a CCAIR data file must not take a page down or print "undefined" (cleanData in ccair-data.jsx).
// The built app runs in jsdom on the real data with one change served in memory; the data files are never written.
// Run after `npm run build:ccair`: node --test tests/ccair-bad-records.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = new URL('../static/ccair/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const SCRIPTS = ['vendor/react-18.3.1.production.min.js', 'vendor/react-dom-18.3.1.production.min.js', 'dist/ccair.js'].map(read);
const ROUTES = ['home', 'research', 'publications', 'people', 'resources', 'materials', 'about', 'contact'];
const CRASH = 'We could not show this page';
const LEAK = /undefined|\bnull\b|NaN|\[object/;

const windows = [];
afterEach(() => { windows.splice(0).forEach((w) => w.close()); });

const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const FILES = 10; // DATA_FILES in ccair-data.jsx

// edits: { 'publications': (data) => newData }. Each edit gets its own copy of the real file.
async function boot(route, edits = {}) {
  const warnings = [];
  const vc = new VirtualConsole();
  vc.on('warn', (...a) => warnings.push(a.join(' ')));
  const dom = new JSDOM(read(route === 'home' ? 'index.html' : `${route}/index.html`),
    { url: 'http://localhost/ccair/' + (route === 'home' ? '' : route + '/'), runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  windows.push(w);
  let served = 0;
  w.fetch = (url) => {
    const name = /data\/([\w-]+)\.json/.exec(url)[1];
    const real = JSON.parse(read(`data/${name}.json`));
    return Promise.resolve({ ok: true, status: 200, json: () => { served++; return Promise.resolve(edits[name] ? edits[name](real) : real); } });
  };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {};
  for (const code of SCRIPTS) w.eval(code);
  w.eval("ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(CCAIRApp))");
  const d = w.document;
  // Read the page only once the app is up, every file has arrived and no section still says it is loading.
  const settled = () => served === FILES && d.querySelector('header.nav') && ![...d.querySelectorAll('.data-state')].some((e) => /^Loading/.test(e.textContent));
  for (const end = Date.now() + 5000; !settled(); await tick(5)) assert.ok(Date.now() < end, `${route} never finished loading`);
  await tick(20);
  const all = (sel) => [...d.querySelectorAll(sel)];
  const text = (sel) => all(sel).map((e) => e.textContent.trim());
  return { d, all, text, warnings };
}

// Nothing the visitor can see or a screen reader can hear holds a leaked value.
function assertClean(app, label) {
  const h1 = app.text('main h1');
  assert.equal(h1.length, 1, label);
  assert.notEqual(h1[0], CRASH, label);
  for (const el of app.all('#root *')) {
    for (const a of el.attributes) assert.doesNotMatch(a.value, LEAK, `${label}: ${el.tagName} ${a.name}`);
    for (const n of el.childNodes) if (n.nodeType === 3) assert.doesNotMatch(n.data, LEAK, `${label}: ${el.tagName} text`);
  }
  assert.deepEqual(app.all('#root a').filter((a) => !a.getAttribute('href')).map((a) => a.textContent), [], `${label}: links without an address`);
}

const real = (name) => JSON.parse(read(`data/${name}.json`));
const first = (edit) => (list) => { edit(list[0]); return list; };

test('the real data draws every page without a warning', async () => {
  for (const route of ROUTES) {
    const app = await boot(route);
    assertClean(app, route);
    assert.deepEqual(app.warnings, [], route);
  }
});

// Every list in every file, with the same bad entry put first.
const inEveryList = (entry) => {
  const add = (list) => [entry, ...list];
  const inside = (...keys) => (o) => { for (const k of keys) o[k] = add(o[k]); return o; };
  return { publications: add, resources: add, courses: add, news: add, materials: add,
    people: inside('students', 'sfsScholars', 'mentees', 'affiliates'), funding: inside('grants', 'awarded', 'collaborations'),
    photos: inside('photos'), friends: inside('friends') };
};

for (const [what, entry] of [['a null', null], ['a number', 5], ['an empty record', {}]]) {
  test(`${what} in every list leaves every page as it was, with a warning naming the file and index`, async () => {
    for (const route of ROUTES) {
      const clean = await boot(route);
      const app = await boot(route, inEveryList(entry));
      assertClean(app, route);
      assert.equal(app.d.getElementById('root').innerHTML, clean.d.getElementById('root').innerHTML, route);
      for (const where of ['publications.json[0]', 'people.json students[0]', 'funding.json grants[0]', 'photos.json photos[0]', 'friends.json friends[0]', 'materials.json[0]']) {
        assert.ok(app.warnings.some((m) => m.includes(where + ' left out')), `${route}: ${where}`);
      }
    }
  });
}

test('a publication with no title is left out and the counts follow', async () => {
  const total = real('publications').length;
  const edits = { publications: first((p) => { delete p.title; }) };
  const list = await boot('publications', edits);
  assertClean(list, 'publications');
  assert.equal(list.all('li.pub').length, total - 1);
  assert.match(list.text('.pub-count')[0], new RegExp(`Showing ${total - 1} of ${total - 1}\\.`));
  assert.deepEqual(list.warnings, ['CCAIR data: publications.json[0] left out: no title']);
  const home = await boot('home', edits);
  assert.equal(home.text('.stat .sr-only')[0], String(total - 1));
});

// Each field of the first record of each list, one at a time: gone, null, a number, an object, a list holding null.
const LISTS = [
  ['publications', (d) => d], ['resources', (d) => d], ['courses', (d) => d], ['news', (d) => d], ['materials', (d) => d],
  ['people', (d) => d.students], ['people', (d) => d.sfsScholars], ['people', (d) => d.mentees], ['people', (d) => d.affiliates], ['people', (d) => [d.director]],
  ['funding', (d) => d.grants], ['funding', (d) => d.awarded], ['funding', (d) => d.collaborations],
  ['photos', (d) => d.photos], ['friends', (d) => d.friends], ['friends', (d) => d.friends.slice(1)],
];
const ROUTES_READING = { publications: ['home', 'research', 'publications'], resources: ['resources'], courses: ['home', 'about'], news: ['home'],
  materials: ['materials'], people: ['home', 'people', 'about'], funding: ['about'], photos: ['home', 'people', 'about'], friends: ['about'] };
const BROKEN = [undefined, null, 5, {}, [null]];

for (const [name, of] of LISTS) {
  test(`a missing or wrong field in ${name}.json never crashes a page or prints a leaked value`, async () => {
    const record = of(real(name))[0];
    const paths = Object.keys(record).flatMap((k) => [[k], ...(record[k] && typeof record[k] === 'object' && !Array.isArray(record[k]) ? Object.keys(record[k]).map((kk) => [k, kk]) : [])]);
    for (const path of paths) {
      for (const value of BROKEN) {
        const edit = (data) => {
          const target = path.slice(0, -1).reduce((o, k) => o[k], of(data)[0]);
          if (value === undefined) delete target[path.at(-1)]; else target[path.at(-1)] = value;
          return data;
        };
        for (const route of ROUTES_READING[name]) assertClean(await boot(route, { [name]: edit }), `${route}, ${path.join('.')} = ${JSON.stringify(value)}`);
      }
    }
  });
}

test('a group that is not a list is left out and the rest of the file stays', async () => {
  const people = await boot('people', { people: (d) => ({ ...d, students: 5 }) });
  assertClean(people, 'people');
  assert.ok(people.text('#director h3')[0]);
  assert.ok(people.all('#affiliates .person').length);
  assert.ok(people.warnings.includes('CCAIR data: people.json students left out: not a list'));
});

test('a file with the wrong top level counts as failed to load, not as empty', async () => {
  for (const value of [null, 5, 'x', {}]) {
    const app = await boot('publications', { publications: () => value });
    assertClean(app, `publications ${JSON.stringify(value)}`);
    assert.match(app.d.querySelector('main .data-state').textContent, /Could not load publications\./);
    assert.equal(app.d.querySelector('main .data-state button').textContent, 'Try again');
    assert.ok(app.warnings.some((m) => m.includes('publications.json does not have the expected shape')));
  }
  for (const [route, name] of [['people', 'people'], ['about', 'funding'], ['about', 'friends'], ['home', 'photos'], ['home', 'paper-pages']]) {
    for (const value of [null, 5, []]) {
      const app = await boot(route, { [name]: () => value });
      assertClean(app, `${route}, ${name} ${JSON.stringify(value)}`);
      assert.ok(app.warnings.some((m) => m.includes(`${name}.json does not have the expected shape`)), `${name} ${JSON.stringify(value)}`);
    }
  }
});
