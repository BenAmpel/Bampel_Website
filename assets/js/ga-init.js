/* Google tag (gtag.js), loaded only on bampel.com itself: local test runs and Netlify preview builds also render this
   partial, and on 2026-10-17 one localhost test of the Pathway Finder sent 720 page views into the live property.
   The measurement id comes from the script tag's data-ga-id. Kept out of the page so the CSP needs no 'unsafe-inline'. */
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
(function () {
  var id = document.currentScript && document.currentScript.getAttribute('data-ga-id');
  if (!id || !/(^|\.)bampel\.com$/.test(location.hostname)) return;
  // Visitors whose browser asks not to be tracked (Global Privacy Control or Do Not Track) get no analytics at all.
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
  var gt = document.createElement('script');
  gt.async = true;
  gt.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
  document.head.appendChild(gt);
  gtag('js', new Date());
  // No Google signals (cross-device and demographics) and no ad personalization.
  gtag('config', id, { allow_google_signals: false, allow_ad_personalization_signals: false });

  // A few visitor actions, counted as events (they become GA4 key events only when marked in Admin > Events):
  // cv_download, paper_pdf, doi_click, scholar_click, email_click. One listener for the whole page, so no markup
  // changes; the names differ from GA's automatic file_download and click events to avoid double counts. An email
  // link sends no address, only that one was clicked.
  function actionFor(a) {
    var href = a.getAttribute('href') || '';
    if (/^mailto:/i.test(href)) return 'email_click';
    var u;
    try { u = new URL(href, location.href); } catch (e) { return null; }
    var p = u.pathname.toLowerCase();
    if (u.hostname === location.hostname) {
      if (/\/cv\.pdf$/.test(p)) return 'cv_download';
      return /\.pdf$/.test(p) ? 'paper_pdf' : null;
    }
    if (/(^|\.)doi\.org$/.test(u.hostname)) return 'doi_click';
    if (u.hostname === 'scholar.google.com') return 'scholar_click';
    return /\.pdf$/.test(p) ? 'paper_pdf' : null;
  }
  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    var name = a && actionFor(a);
    if (!name) return;
    var params = { page_path: location.pathname, transport_type: 'beacon' };
    if (name !== 'email_click') params.link_url = a.href;
    gtag('event', name, params);
  }, true);
})();
