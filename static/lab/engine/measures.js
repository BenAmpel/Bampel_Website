// CCAIR Behavioral Lab: the two optional measures the event log cannot give (netlify/lib/lab/measures.mjs).
// Loaded only when a study has one of them on and this participant agreed to it. Only times leave this file, never text.
(function () {
  'use strict';
  var MIN_CHARS = 40, MAX_BLOCKS = 60, SKIP = 'button, label, select, option, textarea, input, script, style, [aria-hidden="true"], .sr-only';

  // Visible time: a clock that stops while the tab is hidden.
  function timer() {
    var total = 0, since = document.hidden ? null : performance.now();
    function change() { var now = performance.now(); if (document.hidden) { if (since != null) total += now - since; since = null; } else if (since == null) since = now; }
    document.addEventListener('visibilitychange', change);
    return {
      ms: function () { return Math.round(total + (since != null ? performance.now() - since : 0)); },
      stop: function () { var v = this.ms(); document.removeEventListener('visibilitychange', change); total = v; since = null; return v; }
    };
  }

  // Time each paragraph under root is in view: at least half of it, or enough of it to fill half the window.
  function reading(root) {
    var blocks = [], byText = {}, known = new WeakMap(), steps = [], io, mo, queued = null, running = false, i;
    for (i = 0; i <= 100; i++) steps.push(i / 100);
    function settle(b, now) { if (b.since != null) { b.ms += now - b.since; b.since = null; } }
    function update(b) { var now = performance.now(), on = running && b.inView && !document.hidden; if (on && b.since == null) b.since = now; else if (!on) settle(b, now); }
    function seen(list) {
      list.forEach(function (e) {
        var b = known.get(e.target);
        if (!b || (b.el !== e.target && !e.isIntersecting)) return;   // a copy that was taken off the page
        b.el = e.target;
        b.inView = e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= window.innerHeight / 2);
        update(b);
      });
    }
    // A paragraph is the nearest block-level element around some text. Drawing a page again keeps the same paragraph.
    function scan() {
      queued = null;
      if (!running) return;
      var walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), found = new Set(), n, el;
      while ((n = walk.nextNode())) {
        if (!n.nodeValue.trim()) continue;
        el = n.parentElement;
        if (!el || el.closest(SKIP)) continue;
        while (el !== root && /^(inline|contents)$/.test(getComputedStyle(el).display)) el = el.parentElement;
        if (el !== root) found.add(el);
      }
      found.forEach(function (el) {
        if (known.has(el)) return;
        var text = el.textContent.replace(/\s+/g, ' ').trim(), b = Object.prototype.hasOwnProperty.call(byText, text) ? byText[text] : null;
        if (text.length < MIN_CHARS || (b && b.el !== el && b.el.isConnected)) return;
        if (!b) { if (blocks.length >= MAX_BLOCKS) return; b = byText[text] = { ms: 0, since: null, inView: false, el: el }; blocks.push(b); }
        known.set(el, b); io.observe(el);
      });
    }
    function later() { if (queued == null) queued = setTimeout(scan, 100); }
    function visibility() { blocks.forEach(update); }
    function start() {
      if (running) return;
      running = true; known = new WeakMap();
      io = new IntersectionObserver(seen, { threshold: steps });
      mo = new MutationObserver(later); mo.observe(root, { childList: true, subtree: true, characterData: true });
      document.addEventListener('visibilitychange', visibility);
      blocks.forEach(function (b) { if (b.el.isConnected) { known.set(b.el, b); io.observe(b.el); } });
      scan();
    }
    function stop() {
      var now = performance.now();
      if (running) { running = false; io.disconnect(); mo.disconnect(); clearTimeout(queued); queued = null; document.removeEventListener('visibilitychange', visibility); }
      blocks.forEach(function (b) { settle(b, now); b.inView = false; });
      return blocks.map(function (b) { return Math.round(b.ms); });
    }
    start();
    return { stop: stop, resume: start };
  }
  window.LabMeasures = { timer: timer, reading: reading };
})();
