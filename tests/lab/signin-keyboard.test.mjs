// Keyboard pass on /lab/signin/ and the signed-out /lab/admin/ shell (researcher side only; no study, participant or survey code).
// Guards, on each page:
//  1. tab order: the skip link is the first focus stop and targets main#main; one h1; no positive tabindex; the form's
//     fields come in visual order (email, password, then submit; for the admin shell, the admin key, then its button).
//  2. focus indicator: every focus stop gets a visible ring (outline of non-zero width or a box-shadow) from a :focus-visible
//     or :focus rule in the page's real stylesheets (cascade worked out here: specificity, then source order), and the ring
//     colour is a variable both the light and the dark theme define. jsdom has no layout; the ring was also checked in
//     Chromium at 375 and 1280 px in both themes.
//  3. Enter submits: the keys' implicit submission clicks the form's default (submit) button, so each form has one in the
//     form and clicking it sends the request. The network is a stub; nothing real is called.
//  4. failure messages are announced: the role="alert" line is in the page and empty before its text arrives, so a screen
//     reader sees the text change (an alert that arrives already filled is often skipped).
// Reads static/ directly, so it needs no build: node tests/lab/signin-keyboard.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const STATIC = fileURLToPath(new URL('../../static', import.meta.url));
const read = p => readFileSync(STATIC + p, 'utf8');
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await wait(10); }
}
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, summary, [tabindex]';
const stops = doc => [...doc.querySelectorAll(FOCUSABLE)].filter(e => e.getAttribute('tabindex') !== '-1' && !e.closest('[hidden]'));
const label = e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className ? '.' + String(e.className).split(' ')[0] : ''}`;

// A page as the browser gets it: the HTML with its own script elements removed (through the DOM), then the named scripts run in order.
async function open(pagePath, scripts, fetchStub, hash = '') {
  const dom = new JSDOM(read(pagePath), { url: 'http://127.0.0.1/' + pagePath.replace(/^\/|index\.html$/g, '') + hash, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.document.querySelectorAll('script').forEach(el => el.remove());   // removed through the DOM; nothing in them runs (runScripts is outside-only)
  window.Element.prototype.scrollIntoView = function () {};
  const calls = [];
  window.fetch = async (u, o) => { calls.push({ url: String(u), body: o && o.body ? JSON.parse(o.body) : null }); return fetchStub(String(u), o); };
  // Watches every alert line the page makes: one that arrives with text in it is recorded.
  const filledOnArrival = [];
  new window.MutationObserver(records => {
    for (const r of records) for (const n of r.addedNodes) {
      if (n.nodeType !== 1) continue;
      for (const a of [n, ...n.querySelectorAll('[role="alert"]')]) if (a.getAttribute && a.getAttribute('role') === 'alert' && a.textContent) filledOnArrival.push(a.textContent);
    }
  }).observe(window.document.documentElement, { childList: true, subtree: true });
  for (const s of scripts) window.eval(read(s));
  await wait(0);   // lets the observer see the first render before the test acts
  return { window, doc: window.document, calls, filledOnArrival };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// ---- CSS: which rule decides the focus ring for an element -------------------------------------------------------------
const SHEETS = ['/lab/assets/study.css', '/lab/engine/admin.css', '/lab/assets/pages.css'];
const cssDom = new JSDOM('<!doctype html><html></html>');
function rulesOf(files) {
  const out = []; let order = 0;
  const walk = list => { for (const r of list) if (r.selectorText) out.push({ r, order: order++ }); };   // plain style rules; @media blocks only carry theme variables
  for (const f of files) {
    const s = new cssDom.window.CSSStyleSheet(); s.replaceSync(read(f)); walk([...s.cssRules]);
  }
  return out;
}
const specificity = sel => {
  const s = sel.replace(/:where\([^)]*\)/g, '');
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const cls = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)(?!not\()[\w-]+(\([^)]*\))?/g) || []).length;
  const types = (s.replace(/\[[^\]]*\]|[.#:][\w-]+(\([^)]*\))?/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return ids * 10000 + cls * 100 + types;
};
const ringOf = (rules, el, state) => {
  // Rules that apply while the element has focus: a selector with :focus-visible / :focus counts, matched with that pseudo-class removed.
  let best = null;
  for (const { r, order } of rules) {
    for (const sel of r.selectorText.split(',').map(x => x.trim())) {
      const hasFocus = /:focus(-visible)?\b/.test(sel);
      const base = sel.replace(/:focus-visible|:focus-within|:focus/g, '').replace(/:where\(\s*\)/g, '') || '*';
      let ok = false; try { ok = el.matches(base); } catch { ok = false; }
      if (!ok) continue;
      if (!hasFocus && state !== 'base') continue;
      const st = r.style, ow = st.getPropertyValue('outline-width') || (/(^|\s)(\d+px)/.exec(st.getPropertyValue('outline')) || [])[2] || '';
      const outline = st.getPropertyValue('outline') || st.getPropertyValue('outline-style') || '';
      const shadow = st.getPropertyValue('box-shadow');
      if (!outline && !ow && !shadow) continue;
      const cand = { sel, spec: specificity(sel) + (hasFocus ? 0 : 0), order, outline, shadow, color: st.getPropertyValue('outline-color') || outline, hasFocus };
      if (!best || cand.spec > best.spec || (cand.spec === best.spec && cand.order >= best.order)) best = cand;
    }
  }
  return best;
};
const visible = best => best && ((best.outline && !/(^|\s)(none|0|0px)(\s|$)/.test(best.outline.trim().replace(/;$/, '')) && !/^none\b/.test(best.outline)) || (best.shadow && best.shadow !== 'none'));

const PAGES = {
  '/lab/signin/': { file: '/lab/signin/index.html', scripts: ['/lab/assets/contact.js', '/lab/engine/auth.js', '/lab/engine/signin.js'] },
  '/lab/admin/': { file: '/lab/admin/index.html', scripts: ['/lab/engine/seal.js', '/lab/engine/admin.js'] },
};
const none = async () => json(404, {});
let n = 0;
const ok = name => console.log(`ok ${++n} - ${name}`);

for (const [url, { file, scripts }] of Object.entries(PAGES)) {
  const p = await open(file, scripts, none);
  await until(() => p.doc.querySelector('form'), `${url} form`);
  const doc = p.doc, all = stops(doc), first = all[0];

  // 1. tab order
  assert.ok(first.classList.contains('skip'), `${url}: first focus stop is the skip link, got ${label(first)}`);
  assert.equal(first.getAttribute('href'), '#main');
  assert.equal(doc.querySelectorAll('main#main').length, 1, `${url}: one main#main`);
  assert.equal(doc.querySelectorAll('h1').length, 1, `${url}: one h1`);
  assert.ok(![...doc.querySelectorAll('[tabindex]')].some(e => +e.getAttribute('tabindex') > 0), `${url}: no positive tabindex`);
  const form = doc.querySelector('main form'), inForm = all.filter(e => form.contains(e));
  const expected = url === '/lab/signin/' ? ['email', 'pw', 'go'] : ['key', null];
  assert.deepEqual(inForm.map(e => e.id || null), expected, `${url}: form stops in visual order`);
  assert.equal(inForm[inForm.length - 1].type, 'submit', `${url}: the submit button is the last stop in the form`);
  assert.ok(all.indexOf(first) < all.indexOf(inForm[0]), `${url}: skip link before the form`);
  ok(`${url} tab order: skip link first, then the form in visual order, then submit; one h1; main#main`);

  // 2. focus ring, in both themes
  const rules = rulesOf(SHEETS.filter(f => (url === '/lab/signin/' ? true : f !== '/lab/assets/pages.css')));
  for (const e of all) {
    const best = ringOf(rules, e, 'focus');
    assert.ok(visible(best), `${url}: ${label(e)} has no visible focus ring (best rule: ${best ? best.sel + ' ' + best.outline : 'none'})`);
    for (const m of (best.outline + ' ' + best.shadow).matchAll(/var\((--[\w-]+)/g)) {
      const css = read('/lab/assets/study.css');
      const light = css.indexOf(m[1] + ':') > -1;
      const darkBlock = css.split(':root[data-theme="dark"]')[1] || '', mediaBlock = (css.split('@media (prefers-color-scheme: dark)')[1] || '').split('}')[0];
      assert.ok(light && darkBlock.includes(m[1] + ':') && mediaBlock.includes(m[1] + ':'), `${url}: ${m[1]} is defined for light and dark (data-theme and media query)`);
    }
  }
  ok(`${url} focus ring: every focus stop has a visible outline or shadow, in both themes`);
  p.window.close();
}

// 3 and 4 on /lab/signin/: Enter (the default button's click) sends the request; a refusal is announced.
{
  const stub = async (u, o) => {
    const b = JSON.parse(o.body);
    return b.password === 'right-pass' ? json(200, { token: 't'.repeat(30), expiresAt: Date.now() + 1e6, account: { name: 'A', email: b.email, labOwner: false } })
      : json(401, { error: 'bad_password', hint: 'That email and password do not match.' });
  };
  const p = await open('/lab/signin/index.html', ['/lab/assets/contact.js', '/lab/engine/auth.js', '/lab/engine/signin.js'], stub);
  const { doc, window } = p;
  const alertLine = () => doc.getElementById('err');
  const first = alertLine();
  assert.equal(first.getAttribute('role'), 'alert');
  assert.equal(first.textContent, '', 'the alert line is empty until there is something to say');

  // empty form: Enter shows the message in the alert line, marks the field, and puts focus there
  const go = doc.getElementById('go');
  assert.equal(go.type, 'submit'); assert.ok(doc.getElementById('f').contains(go));
  go.click();
  assert.equal(alertLine(), first, 'the same alert node is reused for a validation message');
  assert.match(first.textContent, /Enter your email and password/);
  assert.equal(doc.activeElement, doc.getElementById('email'));
  assert.equal(doc.getElementById('email').getAttribute('aria-invalid'), 'true');
  assert.equal(p.calls.length, 0, 'nothing is sent for an empty form');

  // wrong password: one request, then the message arrives in an alert that was empty when it reached the page
  doc.getElementById('email').value = 'a@example.edu'; doc.getElementById('pw').value = 'wrong';
  doc.getElementById('go').click();
  await until(() => /do not match/.test(doc.getElementById('err').textContent), 'the refusal text');
  assert.equal(p.calls.length, 1); assert.match(p.calls[0].url, /\/api\/lab\/_lab\/auth\/signin$/);
  assert.deepEqual(p.calls[0].body, { email: 'a@example.edu', password: 'wrong', code: '' });
  assert.equal(doc.getElementById('err').getAttribute('role'), 'alert');
  assert.deepEqual(p.filledOnArrival, [], `an alert line arrived already filled: ${p.filledOnArrival.join(' | ')}`);
  assert.equal(doc.activeElement, doc.getElementById('pw'), 'focus goes to the field to fix');
  assert.ok(stops(doc).every(e => e.tabIndex >= 0));
  ok('/lab/signin/ Enter sends the sign-in request; empty and refused submits are announced in an empty role="alert" line');

  // the same through a real Enter key on a field: it must not be swallowed by a key handler
  let blocked = false; for (const id of ['email', 'pw']) doc.getElementById(id).addEventListener('keydown', e => { if (e.defaultPrevented) blocked = true; });
  const ev = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); doc.getElementById('pw').dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false, 'Enter in a field is not cancelled by the page');
  assert.ok(!blocked);
  window.close();
}

// Same, for the link-error view (an unusable invitation link) which is a message shown with its view.
{
  const stub = async () => json(400, { error: 'bad_link', hint: 'This link has already been used.' });
  const p = await open('/lab/signin/index.html', ['/lab/assets/contact.js', '/lab/engine/auth.js', '/lab/engine/signin.js'], stub, '#invite=' + 'a'.repeat(30));
  await until(() => /already been used/.test(p.doc.body.textContent), 'the link error');
  assert.equal(p.doc.querySelector('[role="alert"]').textContent, 'This link has already been used.');
  assert.deepEqual(p.filledOnArrival, [], 'the link error is not inserted already filled');
  ok('/lab/signin/ unusable-link message is announced the same way');
  p.window.close();
}

// 3 and 4 on the signed-out /lab/admin/ shell: the key form's button submits it; a refused key is announced.
{
  const stub = async () => json(403, { error: 'forbidden', hint: 'That key was not accepted.' });
  const p = await open('/lab/admin/index.html', ['/lab/engine/seal.js', '/lab/engine/admin.js'], stub);
  const { doc, calls } = p;
  await until(() => doc.getElementById('keyform'), 'the admin shell');
  const alertLine = doc.getElementById('err');
  assert.equal(alertLine.getAttribute('role'), 'alert'); assert.equal(alertLine.textContent, '');
  const btn = doc.querySelector('#keyform button');
  assert.equal(btn.type, 'submit');
  doc.getElementById('key').value = 'not-a-real-key';
  btn.click();
  await until(() => alertLine.textContent, 'the refusal text');
  assert.match(alertLine.textContent, /key/i);
  assert.equal(doc.getElementById('err'), alertLine, 'the alert node was in the page before the text came');
  assert.ok(calls.length >= 1 && calls.every(c => /^\/?.*\/api\/lab\/_lab\//.test(c.url) || /_lab\//.test(c.url)), 'the shell talks only to the console API');
  assert.deepEqual(p.filledOnArrival, [], 'the admin alert never arrives filled');
  assert.equal(doc.getElementById('signinbox').hidden, false, 'the sign-in choices stay shown after a refusal');
  ok('/lab/admin/ signed-out shell: the key button submits; a refused key is announced in the existing role="alert" line');
  p.window.close();
}
console.log(`1..${n}`);
