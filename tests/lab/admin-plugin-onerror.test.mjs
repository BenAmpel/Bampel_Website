// The study admin (static/lab/engine/admin.js) still opens when its study type's admin file fails to load: loadPlugin
// resolves with no plugin, so the console shows its own tabs instead of hanging with no message. Until this test, the
// onerror handler had slipped behind a // comment on the onload line (#146), so a 404 or network failure on
// /lab/engine/types/<type>-admin.js left the page on "loading" for good. Also checks the normal path still loads the
// plugin. Runs the real admin.js in jsdom against the local lab server on in-memory stores (nothing is saved).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { labServer, listen } from '../../scripts/lab/server.mjs';
import { memBlobs } from './memstore.mjs';

const STATIC = fileURLToPath(new URL('../../static', import.meta.url));
const KEY = 'plugin-err-owner-key-0123456789';
const server = labServer({ getStore: memBlobs(), env: { LAB_ADMIN_KEY: KEY } });
const port = await listen(server, 19700 + Math.floor(Math.random() * 200), '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await wait(20); }
}
const post = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'x-admin-key': KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

const page = readFileSync(STATIC + '/lab/admin/index.html', 'utf8'), TAG = '<script src="/lab/engine/admin.js"></script>';
assert(page.includes(TAG), 'the admin page loads admin.js');
const html = page.split(TAG).join('');
const ADMIN_JS = readFileSync(STATIC + '/lab/engine/admin.js', 'utf8');
const pages = [];
let inFlight = 0;

// Opens the admin for the study; scripts whose path matches failPath fire onerror instead of running.
async function openAdmin(failPath) {
  const dom = new JSDOM(html, { url: base + '/lab/admin/plugin-err/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom, doc = window.document, loaded = [];
  pages.push(window);
  window.sessionStorage.setItem('lab_admin_key', KEY);
  window.fetch = async (u, o) => { inFlight++; try { return await fetch(new URL(u, base), o); } finally { inFlight--; } };
  window.Element.prototype.scrollIntoView = function () {};
  const append = window.HTMLHeadElement.prototype.appendChild;
  window.HTMLHeadElement.prototype.appendChild = function (el) {
    if (el.tagName === 'SCRIPT' && el.src) {
      const path = new URL(el.src).pathname;
      setTimeout(() => {
        if (failPath && failPath.test(path)) return el.onerror && el.onerror();
        window.eval(readFileSync(STATIC + path, 'utf8')); loaded.push(path); el.onload && el.onload();
      }, 0);
      return el;
    }
    return append.call(this, el);
  };
  window.eval(ADMIN_JS);
  await until(() => doc.querySelector('#tabs button[aria-current="true"]'), 'a current section tab (the console opened)');
  return { doc, loaded };
}

try {
  assert((await post('/api/lab/_lab/create', { id: 'plugin-err', name: 'plugin-err', type: 'vignettes' })).ok);
  const plugin = /\/lab\/engine\/types\/[^/]+-admin\.js$/;

  const ok = await openAdmin(null);
  assert(ok.loaded.some(p => plugin.test(p)), 'normal path: the study type admin file loaded');
  assert.equal(ok.doc.getElementById('app').hidden, false, 'normal path: the console is shown');

  const bad = await openAdmin(plugin);
  assert(!bad.loaded.some(p => plugin.test(p)), 'failure path: the type admin file did not run');
  assert.equal(bad.doc.getElementById('app').hidden, false, 'failure path: the console is shown anyway');
  assert.equal(bad.doc.getElementById('signinbox').hidden, true, 'failure path: not sent back to sign-in');
  assert(bad.doc.querySelector('#tabs button[data-tab="participants"]'), 'failure path: the core tabs are there');
  console.log('admin plugin onerror: the console opens with and without the study type admin file');
} finally {
  await until(() => inFlight === 0, 'the pages\' own requests').catch(() => {});
  await wait(50);
  for (const w of pages) w.close();
  server.closeAllConnections?.(); server.close();
}
