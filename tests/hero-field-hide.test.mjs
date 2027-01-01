// Without WebGL the constellation band hides. On the home page its whole section must go, or the section's padding
// leaves an empty strip above the biography; on the Research Explorer only the band goes, never the Explorer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../assets/js/site/hero_field.js", import.meta.url), "utf8");

function run(section) {
  const config = { textContent: JSON.stringify({ bundle: "/b.js", src: "/p.json" }) };
  const root = {
    hidden: false,
    closest: (sel) => (section && sel === ".wg-hero-constellation" ? section : null),
    querySelector: (sel) => (sel === "[data-hero-stage]" ? {} : config),
  };
  const document = {
    readyState: "complete",
    baseURI: "https://example.test/",
    querySelectorAll: () => [root],
    createElement: () => ({ getContext: () => null }),
  };
  vm.runInNewContext(source, { document, URL, window: { requestIdleCallback: (cb) => cb() } });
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
