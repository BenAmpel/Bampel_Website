/* CCAIR App — shell with path routing (/ccair/<page>/) and page focus management */
const { useState, useEffect, useLayoutEffect, useRef } = React;

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return (
      <div className="state">
        <div>
          <h2 style={{ marginBottom: 8 }}>Something went wrong</h2>
          <p style={{ marginBottom: 16 }}>Please refresh the page.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Refresh</button>
        </div>
      </div>
    );
    return this.props.children;
  }
}

const VALID_PAGES = ['home', 'research', 'publications', 'people', 'resources', 'materials', 'about', 'contact'];
const TITLES = {
  home: 'Center for CyberAI Research (CCAIR) — Georgia State University', research: 'Research — CCAIR', publications: 'Publications — CCAIR',
  people: 'People — CCAIR', resources: 'Resources — CCAIR', materials: 'Research materials — CCAIR',
  about: 'About — CCAIR', contact: 'Contact — CCAIR', notfound: 'Page not found | CCAIR',
};

// Each page has a real address, /ccair/<page>/, with its own prerendered HTML file (scripts/build-ccair.js) so it can be
// found by search engines and shared. Old #/<page> links (the app used hash routes until 2026-10-24) are rewritten to
// the path on load, keeping a #/publications?type=... query.
// Any other address under /ccair/ is not a page: Netlify serves /ccair/404.html (status 404) there, and the app shows
// the not-found view ('notfound') instead of the home page. /ccair/home/ is not an address either (home is /ccair/).
function pageFromPath(pathname) {
  const segs = (pathname || window.location.pathname).replace(/^\/ccair\/?/, '').split('/').filter(Boolean);
  if (segs[segs.length - 1] === 'index.html') segs.pop();
  if (!segs.length) return 'home';
  return segs.length === 1 && segs[0] !== 'home' && VALID_PAGES.includes(segs[0]) ? segs[0] : 'notfound';
}
const pathFor = (page) => (page === 'home' ? '/ccair/' : `/ccair/${page}/`);
// The head tags that name the page, kept in step with in-app route changes the way scripts/build-ccair.js writes them
// into each prerendered shell. The not-found view has no address and is noindex, as in 404.html.
function setHeadTag(selector, tagName, attrs) {
  let el = document.head.querySelector(selector);
  if (!el) { el = document.createElement(tagName); document.head.appendChild(el); }
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
}
const removeHeadTag = (selector) => document.head.querySelectorAll(selector).forEach((el) => el.remove());
function syncHead(page) {
  const title = TITLES[page] || TITLES.home;
  document.title = title;
  setHeadTag('meta[property="og:title"]', 'meta', { property: 'og:title', content: title });
  setHeadTag('meta[name="twitter:title"]', 'meta', { name: 'twitter:title', content: title });
  if (page === 'notfound') {
    removeHeadTag('link[rel="canonical"], meta[property="og:url"]');
    setHeadTag('meta[name="robots"]', 'meta', { name: 'robots', content: 'noindex' });
    return;
  }
  const address = `https://bampel.com${pathFor(page)}`; // never from location: no query string, no preview host
  removeHeadTag('meta[name="robots"]');
  setHeadTag('link[rel="canonical"]', 'link', { rel: 'canonical', href: address });
  setHeadTag('meta[property="og:url"]', 'meta', { property: 'og:url', content: address });
}
(function upgradeHashRoute() {
  const m = /^#\/([a-z]*)(\?[^#]*)?/.exec(window.location.hash);
  if (!m) return;
  const page = VALID_PAGES.includes(m[1]) ? m[1] : 'home';
  try { window.history.replaceState(null, '', pathFor(page) + (m[2] || '')); } catch (e) { /* stays on the hash address */ }
})();
// The app puts every new page at the top itself (CCAIRApp's layout effect, with focus on the h1). Left on 'auto', the
// browser's own restore ran after that on the back and forward buttons whenever the page changed without a view
// transition (reduced motion, older browsers), leaving the window mid-page with focus on the h1 above it; on a reload
// it landed at an arbitrary point, since the page renders after load.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
// A same-site link to another CCAIR page is handled here (pushState) so the page changes without a reload, with the
// route transition and focus move below. Modified clicks, new-tab links, downloads and links off the app pass through.
function appLinkTarget(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const a = event.target.closest && event.target.closest('a[href]');
  if (!a || a.target && a.target !== '_self' || a.hasAttribute('download')) return null;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin || !/^\/ccair\/([a-z]+\/)?$/.test(url.pathname)) return null;
  const page = pageFromPath(url.pathname);
  if (url.pathname !== pathFor(page)) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return null; // in-page anchor
  return { page, url };
}

// Route transitions. The new page slides in from the side its nav link sits on (later pages from the right, earlier
// from the left) while the old one fades the other way, so moving through the nav feels spatially consistent. Uses
// same-document View Transitions where available (the nav keeps its own layer and stays put); elsewhere the new page
// simply sweeps in (CSS .page). Never under reduced motion. Any click or key press during a transition finishes it at
// once, and a new route mid-transition replaces it, so nothing waits on an animation. REDUCE_MOTION is read per route
// change (it follows the OS setting live); has-vt is set only while view transitions are in use.
const CAN_VIEW_TRANSITION = typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
const viewTransitionsOn = () => CAN_VIEW_TRANSITION && !window.REDUCE_MOTION;
const syncVtClass = () => document.documentElement.classList.toggle('has-vt', viewTransitionsOn());
if (CAN_VIEW_TRANSITION) syncVtClass();
let activeTransition = null;
const skipActive = () => { if (activeTransition) activeTransition.skipTransition(); };
if (CAN_VIEW_TRANSITION) { window.addEventListener('pointerdown', skipActive, true); window.addEventListener('keydown', skipActive, true); }

function routeTo(next, apply) {
  const from = VALID_PAGES.indexOf(document.documentElement.dataset.page || 'home'), to = VALID_PAGES.indexOf(next);
  document.documentElement.dataset.navDir = to < from ? 'back' : 'forward';
  document.documentElement.dataset.page = next;
  if (CAN_VIEW_TRANSITION) syncVtClass();
  if (!viewTransitionsOn() || document.visibilityState !== 'visible') { apply(); return; }
  document.documentElement.dataset.vt = '';
  const vt = document.startViewTransition(() => ReactDOM.flushSync(apply));
  activeTransition = vt;
  vt.finished.finally(() => { if (activeTransition === vt) { activeTransition = null; delete document.documentElement.dataset.vt; } });
}

// Back and forward return to where the visitor left that history entry. Positions are kept in memory only, so after a
// reload Back lands at the top. Entries are told apart by the Navigation API's key, which survives the replaceState calls
// of the Publications filter. Browsers without it use the pathname, so two visits to one page share one position.
const positions = new Map(); // entry key -> { y, link: the link clicked to leave, or null }
const entryKey = () => window.navigation?.currentEntry?.key || window.location.pathname;

function linkRecord(a, main, byKeyboard) {
  const inMain = !!main && main.contains(a), href = a.getAttribute('href');
  const same = [...(inMain ? main : document).querySelectorAll('a[href]')].filter((el) => el.getAttribute('href') === href);
  return { inMain, href, index: same.indexOf(a), byKeyboard };
}
// The middle of the element is on screen and, outside the sticky nav, below it.
function inViewport(el) {
  if (el.closest('.sheet')) return false; // the open menu is about to unmount with anything focused in it
  const r = el.getBoundingClientRect(), bar = document.querySelector('.nav');
  const top = bar && !bar.contains(el) ? bar.getBoundingClientRect().bottom : 0, middle = r.top + r.height / 2;
  return r.width > 1 && r.height > 1 && middle >= top && middle <= window.innerHeight && window.getComputedStyle(el).visibility !== 'hidden';
}
// Focus after returning part-way down a page: the link the visitor left by, else the first heading on screen, else main.
function focusRestored(main, link) {
  const left = link && [...(link.inMain ? main : document).querySelectorAll('a[href]')].filter((el) => el.getAttribute('href') === link.href)[link.index];
  // The ring shows only if the link was used from the keyboard (WebKit would otherwise ring it after a mouse click).
  if (left && inViewport(left)) { left.focus({ preventScroll: true, focusVisible: link.byKeyboard }); return; }
  const target = [...main.querySelectorAll('h1, h2, h3, h4')].find(inViewport) || main;
  target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true, focusVisible: false }); // a heading is not a control: no ring
}
const scrollToY = (y) => window.scrollTo({ top: y, left: 0, behavior: 'instant' });
// scrollTo stops silently at the end of a page that is still short. Wait up to 5 s for it to grow; the visitor's first
// wheel, touch, pointer or key input, or a new route, cancels. Returns the cancel function.
function whenTallEnough(y, done, onEnd) {
  const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'], until = performance.now() + 5000;
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    inputs.forEach((type) => window.removeEventListener(type, stop, true));
    onEnd();
  };
  const step = () => {
    if (document.documentElement.scrollHeight - window.innerHeight >= y - 1) { stop(); done(); }
    else if (performance.now() > until) stop();
    else frame = window.requestAnimationFrame(step);
  };
  inputs.forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));
  frame = window.requestAnimationFrame(step);
  return stop;
}

function CCAIRApp() {
  const [page, setPage] = useState(() => pageFromPath());
  const mainRef = useRef(null);
  const firstRender = useRef(true);
  const shownPage = useRef(page); // the page in the DOM
  const settled = useRef(true); // false from a route change until its page is in the DOM: scrollY is not yet its own
  const currentKey = useRef(null); // by popstate time the browser is already on the new entry
  const byHistory = useRef(false); // the latest route change came from back or forward
  const cancelRestore = useRef(null); // set while a restore waits for the page to grow

  // Links to other CCAIR pages change the page in place (pushState); the back and forward buttons work (popstate); a
  // link that is not a CCAIR page, or a modified click, behaves as a normal link.
  useEffect(() => {
    document.documentElement.dataset.page = pageFromPath();
    currentKey.current = entryKey();
    // Not while a page change or a restore is pending: scrollY would overwrite a good position.
    const canSave = () => settled.current && !cancelRestore.current;
    const go = (next) => {
      if (cancelRestore.current) cancelRestore.current();
      currentKey.current = entryKey();
      if (next !== shownPage.current) settled.current = false;
      routeTo(next, () => setPage(next));
    };
    const onClick = (event) => {
      const t = appLinkTarget(event);
      if (!t) return;
      event.preventDefault();
      if (t.url.href !== window.location.href) {
        if (canSave()) positions.set(entryKey(), { y: window.scrollY, link: linkRecord(event.target.closest('a[href]'), mainRef.current, event.detail === 0) });
        window.history.pushState(null, '', t.url.pathname + t.url.search + t.url.hash);
      }
      byHistory.current = false;
      go(t.page);
    };
    const onPop = () => {
      // Left by back or forward, so no link to return focus to.
      if (canSave()) positions.set(currentKey.current, { y: window.scrollY, link: null });
      else if (cancelRestore.current && positions.has(currentKey.current)) positions.get(currentKey.current).link = null;
      byHistory.current = true;
      go(pageFromPath());
    };
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', onPop);
    return () => { document.removeEventListener('click', onClick); window.removeEventListener('popstate', onPop); };
  }, []);

  // Layout effect: the scroll position and focus are set in the same commit as the new page, inside the view transition.
  useLayoutEffect(() => {
    syncHead(page);
    if (firstRender.current) { firstRender.current = false; return; }
    shownPage.current = page;
    if (pageFromPath() === page) settled.current = true;
    if (cancelRestore.current) cancelRestore.current();
    // Back or forward with the mobile menu open: the menu closes only after this effect, and its scroll lock on <html>
    // would swallow the scroll below.
    document.documentElement.classList.remove('menu-open');
    const main = mainRef.current;
    const saved = byHistory.current && settled.current ? positions.get(entryKey()) : null;
    if (!saved || saved.y < 1) {
      window.scrollTo(0, 0);
      // Move focus to the new page so screen readers announce it.
      const h1 = main && main.querySelector('h1');
      if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      return;
    }
    const focus = () => focusRestored(main, saved.link);
    scrollToY(saved.y);
    focus();
    if (Math.abs(window.scrollY - saved.y) < 2) return;
    cancelRestore.current = whenTallEnough(saved.y, () => { scrollToY(saved.y); focus(); }, () => { cancelRestore.current = null; });
  }, [page]);

  const pages = { home: HomePage, research: ResearchPage, publications: PublicationsPage, people: PeoplePage, resources: ResourcesPage, materials: MaterialsPage, about: AboutPage, contact: ContactPage, notfound: NotFoundView };
  const Page = pages[page] || HomePage;

  // The nav and footer sit outside DataProvider: they use no data, so they paint at once and never wait on a fetch. The
  // page itself renders at once too (its h1 first); each data section shows its own loading line (DataSection).
  return (
    <>
      <CCAIRNav currentPage={page} />
      <DataProvider>
        <main id="main-content" ref={mainRef}>
          <ErrorBoundary key={page}><Page /></ErrorBoundary>
        </main>
      </DataProvider>
      <CCAIRFooter />
    </>
  );
}

window.CCAIR = window.CCAIR || {};
Object.assign(window.CCAIR, { CCAIRApp });
Object.assign(window, { CCAIRApp });
