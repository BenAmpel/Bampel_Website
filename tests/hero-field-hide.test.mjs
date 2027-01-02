// The constellation band (assets/js/site/hero_field.js). Without WebGL it hides. On the home page its whole section must go, or the section's padding
// leaves an empty strip above the biography; on the Research Explorer only the band goes, never the Explorer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../assets/js/site/hero_field.js", import.meta.url), "utf8");

function run(section, readyState = "complete") {
  const config = { textContent: JSON.stringify({ bundle: "/b.js", src: "/p.json" }) };
  const root = {
    hidden: false,
    closest: (sel) => (section && sel === ".wg-hero-constellation" ? section : null),
    querySelector: (sel) => (sel === "[data-hero-stage]" ? {} : config),
  };
  const document = {
    readyState,
    baseURI: "https://example.test/",
    querySelectorAll: () => [root],
    createElement: () => ({ getContext: () => null }),
  };
  const window = { requestIdleCallback: (cb) => cb(), addEventListener() {} };
  vm.runInNewContext(source, { document, URL, window });
  return root;
}

test("home page: the whole section is hidden", () => {
  const section = { hidden: false };
  run(section);
  assert.equal(section.hidden, true);
});

test("Research Explorer: only the band is hidden", () => {
  assert.equal(run(null).hidden, true);
});

test("no WebGL: the band goes at once, not after the page has loaded and gone idle", () => {
  const section = { hidden: false };
  run(section, "loading");
  assert.equal(section.hidden, true);
});

// A drawn band, with three.js stood in for. Returns what happened to the views made in it.
async function drawn() {
  const views = [];
  const listeners = {};
  const classes = new Set();
  const config = { textContent: JSON.stringify({ bundle: "/b.js", src: "/p.json" }) };
  const stage = { addEventListener: (type, cb, capture) => (listeners[type] = { cb, capture }) };
  const root = {
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    closest: () => null,
    querySelector: (sel) => (sel === "[data-hero-stage]" ? stage : config),
  };
  const Site3D = {
    supported: () => true,
    heroData: { fromPublications: () => ({}) },
    hero: {
      create(el, opts) {
        const view = { disposed: false, dispose: () => (view.disposed = true), setTheme() {}, focus() {} };
        views.push(view);
        opts.onReady();
        return view;
      },
    },
  };
  const document = {
    readyState: "complete",
    baseURI: "https://example.test/",
    body: { classList: { contains: () => true } },
    querySelectorAll: () => [root],
    createElement: () => ({ getContext: () => ({ getExtension: () => null }) }),
  };
  const window = {
    Site3D,
    requestIdleCallback: (cb) => cb(),
    matchMedia: () => ({ addEventListener: (type, cb) => (listeners.motion = { cb }) }),
  };
  const fetch = async () => ({ ok: true, json: async () => [] });
  class MutationObserver { observe() {} }
  vm.runInNewContext(source, { document, URL, window, fetch, MutationObserver });
  await new Promise((resolve) => setImmediate(resolve));
  return { views, listeners, classes };
}

test("a change to the reduced-motion setting replaces the view, which reads the setting only once", async () => {
  const { views, listeners, classes } = await drawn();
  listeners.motion.cb();
  assert.deepEqual(views.map((v) => v.disposed), [true, false]);
  assert.ok(classes.has("is-live"));
});

test("a graphics context that comes back gets a new view (the event does not bubble, so it is captured)", async () => {
  const { views, listeners, classes } = await drawn();
  assert.equal(listeners.webglcontextrestored.capture, true);
  listeners.webglcontextrestored.cb();
  assert.deepEqual(views.map((v) => v.disposed), [true, false]);
  assert.ok(classes.has("is-live"));
});

// The band scrolled into or past: hiding it moves what follows up by its height, unless the browser scrolls to match.
function hideAbove({ anchored, top = -480 }) {
  const scrolls = [];
  const next = { offsetHeight: 40, getBoundingClientRect: () => ({ top: root.hidden && !anchored ? -250 : 250 }) };
  // The partial's script tag sits right after the band and has no box to measure.
  const tag = { offsetHeight: 0, nextElementSibling: next, getBoundingClientRect: () => ({ top: 0 }) };
  const root = {
    hidden: false,
    nextElementSibling: tag,
    getBoundingClientRect: () => ({ top }),
    closest: () => null,
    querySelector: (sel) => (sel === "[data-hero-stage]" ? {} : { textContent: "{}" }),
  };
  const document = { querySelectorAll: () => [root], createElement: () => ({ getContext: () => null }) };
  vm.runInNewContext(source, { document, window: { scrollBy: (to) => scrolls.push(to.top) } });
  return scrolls;
}

test("a reader scrolled into or past the band stays where they were when it goes", () => {
  assert.deepEqual(hideAbove({ anchored: false }), [-500]);
});

test("no second correction where the browser already held the page, and none for a reader above the band", () => {
  assert.deepEqual(hideAbove({ anchored: true }), []);
  assert.deepEqual(hideAbove({ anchored: false, top: 300 }), []);
});
