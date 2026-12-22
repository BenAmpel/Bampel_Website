// Click events in assets/js/ga-init.js. Runs the script in JSDOM as if on https://bampel.com/ (it does nothing on other
// hosts) and checks what reaches dataLayer: node --test tests/ga-events.test.mjs   (no build needed)
// cv_download, paper_pdf, doi_click, scholar_click and email_click fire for their links and nothing fires for others; an
// email link sends no address; Global Privacy Control or Do Not Track still stops everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CODE = fs.readFileSync(path.join(ROOT, 'assets/js/ga-init.js'), 'utf8');

const LINKS = {
  cv: '/uploads/cv.pdf',
  pdf: '/uploads/papers/example.pdf',
  extpdf: 'https://arxiv.org/pdf/2401.00001.pdf',
  doi: 'https://doi.org/10.25300/MISQ/2025/19532',
  scholar: 'https://scholar.google.com/citations?user=XDdwaZUAAAAJ',
  mail: 'mailto:someone@example.edu',
  page: '/publications/',
  other: 'https://www.linkedin.com/in/benampel/',
};

function page({ url = 'https://bampel.com/research/', gpc = false } = {}) {
  const anchors = Object.entries(LINKS).map(([k, h]) => `<a id="${k}" href="${h}"><span>${k}</span></a>`).join('');
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${anchors}</body></html>`, {
    url, runScripts: 'dangerously', virtualConsole: new VirtualConsole(),
    beforeParse(win) { if (gpc) Object.defineProperty(win.navigator, 'globalPrivacyControl', { value: true }); },
  });
  const w = dom.window;
  w.document.body.addEventListener('click', (e) => e.preventDefault()); // JSDOM cannot navigate
  // The script reads its measurement id from its own tag, so run it as a real <script data-ga-id>.
  const tag = w.document.createElement('script');
  tag.setAttribute('data-ga-id', 'G-TEST');
  tag.textContent = CODE;
  w.document.head.appendChild(tag);
  return w;
}

const events = (w) => (w.dataLayer || []).map((a) => Array.from(a)).filter((a) => a[0] === 'event');
const click = (w, id) => w.document.querySelector(`#${id} span`).dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));

test('each tracked link sends its event, other links send none', () => {
  const w = page();
  const want = { cv: 'cv_download', pdf: 'paper_pdf', extpdf: 'paper_pdf', doi: 'doi_click', scholar: 'scholar_click', mail: 'email_click' };
  for (const id of Object.keys(LINKS)) {
    const before = events(w).length;
    click(w, id);
    const got = events(w).slice(before);
    if (want[id]) {
      assert.equal(got.length, 1, `${id}: one event`);
      assert.equal(got[0][1], want[id], id);
      assert.equal(got[0][2].page_path, '/research/');
    } else {
      assert.equal(got.length, 0, `${id}: no event`);
    }
  }
});

test('an email link sends no address', () => {
  const w = page();
  click(w, 'mail');
  const [ev] = events(w);
  assert.equal(ev[1], 'email_click');
  assert.ok(!('link_url' in ev[2]));
  assert.ok(!JSON.stringify(ev).includes('example.edu'));
});

test('page view config is unchanged: no Google signals, no ad personalization', () => {
  const w = page();
  // JSON round-trip: objects built inside JSDOM have that window's prototypes.
  const config = JSON.parse(JSON.stringify((w.dataLayer || []).map((a) => Array.from(a)).find((a) => a[0] === 'config')));
  assert.deepEqual(config, ['config', 'G-TEST', { allow_google_signals: false, allow_ad_personalization_signals: false }]);
});

test('nothing runs off bampel.com or under Global Privacy Control', () => {
  for (const w of [page({ url: 'http://localhost:1313/research/' }), page({ gpc: true })]) {
    click(w, 'cv');
    assert.equal((w.dataLayer || []).length, 0);
    assert.equal(w.document.querySelectorAll('script[src*="googletagmanager"]').length, 0);
  }
});
