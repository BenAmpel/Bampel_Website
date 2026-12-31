// The Ready to launch panel at the top of Edit study (static/lab/engine/admin.js) and the gate on the lab console's List button.
//  - the panel shows "Ready to launch: X of Y done", and each row says Done or To do in words (the mark is decoration)
//  - a Fix button opens the right tab and section and puts focus on the control; it is left out where the role cannot act
//  - listing a study with required items not done opens an inline panel (no window.confirm); "List anyway" needs a typed
//    reason, which lands in the study's activity log; a study that is ready lists at once
// Runs the real admin.js in jsdom against the local lab server on in-memory stores (nothing is saved).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { labServer, listen } from '../../scripts/lab/server.mjs';
import { memBlobs } from './memstore.mjs';

const STATIC = fileURLToPath(new URL('../../static', import.meta.url));
const KEY = 'check-ui-owner-key-0123456789';
const server = labServer({ getStore: memBlobs(), env: { LAB_ADMIN_KEY: KEY } });
const port = await listen(server, 19900 + Math.floor(Math.random() * 300), '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await wait(20); }
}
const api = async (path, body, key = KEY) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json() }; };

const page = readFileSync(STATIC + '/lab/admin/index.html', 'utf8'), TAG = '<script src="/lab/engine/admin.js"></script>';
const html = page.split(TAG).join(''), ADMIN_JS = readFileSync(STATIC + '/lab/engine/admin.js', 'utf8');
const windows = [];
let inflight = 0;
const track = p => { inflight++; return p.finally(() => { inflight--; }); };

function open(url, key) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/navigation/i.test(e.message)) console.error(e); });
  const dom = new JSDOM(html, { url: base + url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const { window } = dom;
  windows.push(window);
  window.sessionStorage.setItem('lab_admin_key', key);
  window.fetch = (u, o) => track(fetch(new URL(u, base), o)).then(res => { for (const m of ['json', 'text']) { const f = res[m].bind(res); res[m] = () => track(f()); } return res; });
  window.Element.prototype.scrollIntoView = function () {};
  let confirmed = 0; window.confirm = () => { confirmed++; return true; }; window.confirmCount = () => confirmed;
  const append = window.HTMLHeadElement.prototype.appendChild;
  window.HTMLHeadElement.prototype.appendChild = function (el) {
    if (el.tagName === 'SCRIPT' && el.src) {
      const path = new URL(el.src).pathname;
      setTimeout(() => { let src = null; try { src = readFileSync(STATIC + path, 'utf8'); } catch (e) {} if (src == null) return el.onerror && el.onerror(); window.eval(src); el.onload && el.onload(); }, 0);
      return el;
    }
    return append.call(this, el);
  };
  window.eval(ADMIN_JS);
  return window;
}
const settle = async () => { do { await wait(50); } while (inflight > 0); };
const shown = doc => [...doc.querySelectorAll('section[data-tab]')].filter(s => !s.hidden).map(s => s.getAttribute('data-tab'));

try {
  for (const [id, body] of [['ui-draft', { type: 'vignettes' }], ['ui-ready', { type: 'quiz', template: 'graded-quiz' }]]) assert((await api('/api/lab/_lab/create', { id, name: id, ...body })).j.ok, id);
  const viewerKey = (await api('/api/lab/ui-draft/admin/team-add', { name: 'Vera', role: 'viewer' })).j.key;
  assert(viewerKey);

  // ---------- the panel, as the owner ----------
  {
    const window = open('/lab/admin/ui-draft/', KEY), doc = window.document;
    const box = await until(() => { const b = doc.getElementById('launchcheck'); return b && b.querySelector('.launch-item') && b; }, 'the panel');
    const head = box.querySelector('h2');
    const items = [...box.querySelectorAll('.launch-item')], done = items.filter(i => i.getAttribute('data-ok') === '1').length;
    assert.equal(head.textContent, `Ready to launch: ${done} of ${items.length} done`);
    assert(done > 0 && done < items.length, 'some done, some to do');
    assert.equal(box.querySelector('section').getAttribute('aria-labelledby'), 'launchhead');
    for (const i of items) {
      const state = i.querySelector('.launch-state').textContent;
      assert.equal(state, i.getAttribute('data-ok') === '1' ? 'Done' : 'To do', 'the state is in words');
      assert.equal(i.querySelector('.launch-mark').getAttribute('aria-hidden'), 'true', 'the mark is decoration');
      assert(i.querySelector('.launch-detail').textContent.length > 10, 'one line of detail');
      assert(/^(Required|Recommended)$/.test(i.querySelector('.pill').textContent));
      assert.equal(!!i.querySelector('button[data-fix]'), i.getAttribute('data-ok') === '0', 'a Fix button on each item still to do');
    }
    assert(/required items? (is|are) still to do/.test(box.textContent));
    assert(!/json|netlify|env var|blob/i.test(box.textContent), 'plain words');
    const row = id => box.querySelector(`[data-check="${id}"]`);
    assert.equal(row('consent_text').getAttribute('data-ok'), '0');
    assert.equal(row('minutes').getAttribute('data-ok'), '1');
    assert.equal(window.confirmCount(), 0);

    // Fix: consent text -> Edit study, Sign-up & consent
    row('consent_text').querySelector('button[data-fix]').click();
    await until(() => doc.querySelector('#subtabs [data-sub="consent"][aria-current="true"]'), 'the consent section');
    assert.deepEqual(shown(doc), ['content']);
    // Fix: IRB -> the box itself has focus
    row('irb_approved').querySelector('button[data-fix]').click();
    await until(() => doc.activeElement && doc.activeElement.getAttribute('data-path') === 'consent.approved', 'focus on the IRB box');
    // Fix: sample size -> the quota box
    row('sample_size').querySelector('button[data-fix]').click();
    await until(() => doc.activeElement && doc.activeElement.getAttribute('data-quota') === 'total', 'focus on the quota box');
    // Fix: study key -> Encryption
    row('study_key').querySelector('button[data-fix]').click();
    await until(() => shown(doc)[0] === 'privacy', 'the Encryption tab');
    // Fix: self-test (owner) -> Participants, Testing tools open, button focused
    doc.querySelector('#tabs [data-tab="content"]').click();
    await until(() => shown(doc)[0] === 'content', 'Edit study again');
    row('self_test').querySelector('button[data-fix]').click();
    await until(() => shown(doc)[0] === 'participants' && doc.activeElement && doc.activeElement.id === 'selftest', 'the self-test button');
    assert.equal(doc.querySelector('.testing-tools').open, true);
    // Fix: preview -> the preview bar
    doc.querySelector('#tabs [data-tab="content"]').click();
    await until(() => shown(doc)[0] === 'content', 'Edit study once more');
    row('previewed').querySelector('button[data-fix]').click();
    await until(() => doc.activeElement && doc.activeElement.id === 'preview', 'the preview button');

    // After the study is saved with an IRB tick, the panel follows the saved version when Edit study is opened again.
    const c = (await api('/api/lab/ui-draft/admin/content')).j; for (const k of Object.keys(c)) if (k[0] === '_') delete c[k];
    c.consent.paragraphs = ['A real consent paragraph.']; c.consent.approved = true;
    assert.equal((await api('/api/lab/ui-draft/admin/content-save', { content: c, baseVersion: c.version })).status, 200);
    doc.querySelector('#tabs [data-tab="participants"]').click();
    doc.querySelector('#tabs [data-tab="content"]').click();
    await until(() => { const r = doc.querySelector('[data-check="irb_approved"]'); return r && r.getAttribute('data-ok') === '1'; }, 'the IRB item done');
    assert.equal(doc.querySelector('[data-check="consent_text"]').getAttribute('data-ok'), '1');
    await settle();
  }

  // ---------- the panel, as a viewer: no Fix button for things a viewer cannot do ----------
  {
    const window = open('/lab/admin/ui-draft/', viewerKey), doc = window.document;
    await until(() => doc.querySelector('#tabs [data-tab="content"]'), 'the tabs');
    doc.querySelector('#tabs [data-tab="content"]').click();
    const box = await until(() => { const b = doc.getElementById('launchcheck'); return b && b.querySelector('.launch-item') && b; }, 'the viewer\'s panel');
    assert(box.querySelector('[data-check="study_key"] button[data-fix]'), 'a viewer can go to the Encryption tab');
    assert(!box.querySelector('[data-check="previewed"] button[data-fix]'), 'a viewer cannot preview');
    assert(!box.querySelector('[data-check="self_test"] button[data-fix]'), 'a viewer cannot run the self-test');
    await settle();
  }

  // ---------- a live study has no panel ----------
  {
    const live = await api('/api/lab/ui-draft/admin/create', { count: 1 });
    const code = live.j.created[0].code;
    const login = await (await fetch(base + '/api/lab/ui-draft/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).json();
    assert(login.token, JSON.stringify(login));
    await fetch(base + '/api/lab/ui-draft/consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: login.token, agree: true }) });
    const window = open('/lab/admin/ui-draft/', KEY), doc = window.document;
    await until(() => /^Live/.test(doc.getElementById('studystate').textContent), 'the Live status');
    doc.querySelector('#tabs [data-tab="content"]').click();
    await until(() => doc.getElementById('contentinfo').textContent, 'Edit study loaded');
    await settle(); await wait(100);
    assert.equal(doc.getElementById('launchcheck').innerHTML, '', 'no panel once real people have signed up');
  }

  // ---------- the lab console: List ----------
  {
    const window = open('/lab/admin/', KEY), doc = window.document;
    const listBtn = id => doc.querySelector(`button[data-list="${id}|1"]`);
    await until(() => listBtn('ui-draft') && listBtn('ui-ready'), 'the study table');
    // A study with required items not done: an inline panel, no window.confirm, nothing listed yet.
    // (ui-draft's consent was saved above, but it still has no study key.)
    listBtn('ui-draft').click();
    const form = await until(() => doc.getElementById('lgf'), 'the inline panel');
    assert.equal(doc.activeElement, doc.getElementById('lghead'), 'focus moves to the panel heading');
    assert.match(doc.getElementById('lghead').textContent, /ui-draft is not ready to list/);
    assert(form.querySelectorAll('li').length >= 1 && /Study key/.test(form.textContent), 'the missing required items are listed');
    assert(!/Recommended/.test(form.textContent) && !/Minutes per session/.test(form.textContent), 'only required items');
    assert.equal(window.confirmCount(), 0, 'no window.confirm');
    // No reason: refused.
    form.requestSubmit();
    await until(() => /reason/.test(doc.getElementById('err').textContent), 'the reason error');
    assert.equal((await api('/api/lab/_lab/studies')).j.find(s => s.id === 'ui-draft').listed, false);
    // Cancel returns focus to the List button.
    doc.getElementById('lgcancel').click();
    assert.equal(doc.getElementById('lgf'), null); assert.equal(doc.activeElement, listBtn('ui-draft'));
    // List anyway, with a reason.
    listBtn('ui-draft').click();
    await until(() => doc.getElementById('lgf'), 'the panel again');
    doc.getElementById('lgreason').value = 'Pilot with the lab team only';
    doc.getElementById('lgf').requestSubmit();
    await until(() => doc.querySelector('button[data-list="ui-draft|0"]'), 'the study listed (the button now says Unlist)');
    assert.equal((await api('/api/lab/_lab/studies')).j.find(s => s.id === 'ui-draft').listed, true);
    const log = (await api('/api/lab/ui-draft/admin/activity')).j.find(x => x.action === 'study.list');
    assert(log && /Pilot with the lab team only/.test(log.detail), JSON.stringify(log));
    // A study with every required item done lists straight away.
    const c = (await api('/api/lab/ui-ready/admin/content')).j; for (const k of Object.keys(c)) if (k[0] === '_') delete c[k];
    c.consent.approved = true;
    assert.equal((await api('/api/lab/ui-ready/admin/content-save', { content: c, baseVersion: c.version })).status, 200);
    assert((await api('/api/lab/ui-ready/admin/seal-set', { allowUnsealed: true, confirm: 'NO KEY' })).j.ok);
    assert.equal((await api('/api/lab/ui-ready/admin/checklist')).j.ready, true, 'the quiz template is ready once its key choice is made');
    listBtn('ui-ready').click();
    await until(() => doc.querySelector('button[data-list="ui-ready|0"]'), 'the ready study listed with no panel');
    assert.equal(doc.getElementById('lgf'), null);
    await settle();
  }
  console.log('checklist-ui: panel rows say Done or To do, Fix opens the right place, the List gate asks for a reason and logs it');
} finally {
  await settle().catch(() => {});
  for (const w of windows) try { w.close(); } catch (e) {}
  server.close();
}
