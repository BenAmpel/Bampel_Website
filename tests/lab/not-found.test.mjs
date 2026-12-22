// Unknown /lab/ addresses answer 404 with a lab-styled page (static/lab/404.html), through the rule in layouts/index.redirects
// (the template Hugo turns into Netlify's _redirects file). No network or Netlify needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const read = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

const html = read('../../static/lab/404.html');
assert.equal((html.match(/<h1[ >]/g) || []).length, 1, 'one h1');
assert.match(html, /<main[^>]*id="main"/, 'main#main');
assert.match(html, /class="skip" href="#main"/, 'skip link');
assert.match(html, /<meta name="robots" content="noindex">/, 'noindex');
assert.match(html, /<title>Page not found \| CCAIR Behavioral Lab<\/title>/, 'unique title');
assert.match(html, /<a class="btn" href="\/lab\/">/, 'links to /lab/');
assert.match(html, /<a class="btn secondary" href="\/lab\/guide\/">/, 'links to /lab/guide/');
assert.match(html, /href="\/lab\/assets\/pages\.css"/, 'uses the shared lab page CSS');
assert.doesNotMatch(html, /\sstyle=|<style/i, 'no inline styles');
assert.doesNotMatch(html, /<script/i, 'no scripts');
assert.doesNotMatch(html, /[—–]/, 'no dashes as punctuation tics');

// Rule order: Netlify reads _redirects first and then netlify.toml, and takes the first match. The 404 rule must come after
// every other /lab rule in either file, and the lab rewrites that live in netlify.toml must be repeated ahead of it.
const rules = read('../../layouts/index.redirects').split('\n').filter(l => /^\/lab\//.test(l)).map(l => l.trim().split(/\s+/));
const idx = from => rules.findIndex(r => r[0] === from);
const nf = idx('/lab/*');
assert.ok(nf >= 0, 'catch-all rule exists');
assert.deepEqual(rules[nf], ['/lab/*', '/lab/404.html', '404'], 'catch-all answers with status 404');
assert.equal(nf, rules.length - 1, 'catch-all is the last /lab rule in the redirects template');
const toml = read('../../netlify.toml');
const tomlLab = [...toml.matchAll(/\[\[redirects\]\]\s*\n\s*from = "(\/lab[^"]*)"\s*\n\s*to = "([^"]*)"\s*\n\s*status = (\d+)/g)];
assert.ok(tomlLab.length >= 2, 'netlify.toml lab rewrites found');
for (const [, from, to, status] of tomlLab) {
  const i = idx(from);
  assert.ok(i >= 0 && i < nf, `${from} repeated before the catch-all`);
  assert.deepEqual(rules[i], [from, to, status + '!'], `${from} repeated, forced`);
}
assert.ok(!/force\s*=\s*true/.test(read('../../layouts/index.redirects')), 'catch-all is not forced, so real files win');
assert.equal(rules.filter(r => r[0] === '/lab/*').length, 1, 'one catch-all');
assert.ok(!toml.match(/from = "\/lab\/\*"/), 'no second catch-all in netlify.toml');
for (const p of ['signin', 'guide', 'support', 'analysis', 'account', 'timing', 'studies']) {
  assert.ok(!rules.some(r => r[0].startsWith(`/lab/${p}`)), `no rule rewrites /lab/${p}`);
}

const pages = read('../../static/lab/assets/pages.css');
assert.match(pages, /\.labfoot a \{ display: inline-block; min-height: 24px/, 'footer link at least 24 px tall');
console.log('ok lab not-found');
