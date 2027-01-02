/* CCAIR Student Guide: dataset catalog search and category filter, and the print button on the printable one-pagers
   (progressive enhancement). Without JavaScript the full list shows and the controls stay hidden. Nothing typed here
   is stored or sent, and no analytics event is recorded. */
(function () {
  'use strict';
  var printBtn = document.querySelector('[data-print]');
  if (printBtn) {
    printBtn.hidden = false;
    printBtn.addEventListener('click', function () { window.print(); });
  }

  var form = document.querySelector('[data-ds-controls]');
  var list = document.getElementById('ds-list');
  if (!form || !list) return;
  var q = document.getElementById('ds-q'), cat = document.getElementById('ds-cat');
  var status = document.getElementById('ds-status'), empty = document.getElementById('ds-empty');
  var items = Array.prototype.slice.call(list.querySelectorAll('.ds'));
  // Search text: everything shown in the entry (name, category, description, caveats, access, license, type, dates).
  var texts = items.map(function (li) { return li.textContent.replace(/\s+/g, ' ').toLowerCase(); });
  var total = items.length;
  var word = function (n) { return n + ' dataset' + (n === 1 ? '' : 's'); };
  var timer;

  function apply() {
    var terms = q.value.toLowerCase().split(/\s+/).filter(Boolean), c = cat.value, shown = 0;
    items.forEach(function (li, i) {
      var text = texts[i];
      var ok = (!c || li.getAttribute('data-cat') === c) && terms.every(function (t) { return text.indexOf(t) !== -1; });
      li.hidden = !ok;
      if (ok) { shown++; li.classList.add('in'); }
    });
    empty.hidden = shown !== 0;
    status.textContent = shown === total ? 'Showing ' + word(total) + '.' : 'Showing ' + shown + ' of ' + word(total) + '.';
  }

  // A #ds-... link must show its entry, so an address that names one the filter hid clears the filter first.
  window.addEventListener('hashchange', function () {
    var target = document.getElementById(location.hash.slice(1));
    var li = target && target.closest('.ds');
    if (!li || !li.hidden) return;
    clearTimeout(timer);
    q.value = '';
    cat.value = '';
    apply();
    target.scrollIntoView();
  });

  // Going back, the browser can put the earlier search or category back into the controls after this script has run,
  // with the full list still showing, so filter again once the page is up.
  window.addEventListener('pageshow', function () {
    setTimeout(function () { if (q.value || cat.value) apply(); }, 0);
  });

  form.hidden = false;
  var hint = document.querySelector('[data-ds-hint]');
  if (hint) hint.hidden = false;
  form.addEventListener('submit', function (e) { e.preventDefault(); apply(); });
  q.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(apply, 150); });
  cat.addEventListener('change', apply);
})();
