/* CCAIR Data — context provider for JSON data loading */
const { createContext, useContext, useState: useDataState, useEffect: useDataEffect, useRef: useDataRef, useCallback: useDataCallback } = React;

const DataCtx = createContext(null);
// Load status per file ('loading', 'ready', 'failed', or 'retrying' after "Try again"). The page renders at once from
// FALLBACKS; each data section waits for its own files (DataSection), so the h1 and the text that needs no data never
// wait on a fetch.
const DataStatusCtx = createContext({});
const DataRetryCtx = createContext(() => {});

// How long one request may take, headers and body together, and the pause before the one quiet second try.
const LOAD_LIMIT_MS = 20000;
const RETRY_DELAY_MS = 1000;

const DATA_FILES = {
  publications: '/ccair/data/publications.json',
  people: '/ccair/data/people.json',
  resources: '/ccair/data/resources.json',
  funding: '/ccair/data/funding.json',
  courses: '/ccair/data/courses.json',
  news: '/ccair/data/news.json',
  materials: '/ccair/data/materials.json',
  paperPages: '/ccair/data/paper-pages.json',
  photos: '/ccair/data/photos.json',
  friends: '/ccair/data/friends.json',
};
// What a page reads while its file loads or after it fails, so one failed fetch affects one section, not the whole site.
// paper-pages.json is generated at build time (scripts/build-ccair.js); the site still works if it is missing.
const FALLBACKS = {
  publications: [], people: { students: [], mentees: [], affiliates: [] }, resources: [],
  funding: { grants: [], awarded: [], collaborations: [] }, courses: [], news: [], materials: [], paperPages: {}, photos: { photos: [] }, friends: { friends: [] },
};

// Loads one JSON file, trying twice, then calls done(error, value) once. Returns a function that cancels the load.
function loadJson(url, done) {
  let controller, timer, tries = 0, cancelled = false;
  const attempt = () => {
    const request = controller = new AbortController();
    let over = false; // an answer that arrives after the time limit is ignored
    const finish = (error, value) => {
      if (over || cancelled) return;
      over = true;
      clearTimeout(timer);
      if (error && ++tries < 2) timer = setTimeout(attempt, RETRY_DELAY_MS);
      else done(error, value);
    };
    timer = setTimeout(() => { finish(new Error(`Timed out loading ${url}`)); request.abort(); }, LOAD_LIMIT_MS);
    fetch(url, { signal: request.signal }).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
      return r.json();
    }).then((value) => finish(null, value), (error) => finish(error || new Error(`Failed to load ${url}`)));
  };
  attempt();
  return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
}

function DataProvider({ children }) {
  const [state, setState] = useDataState(() => ({
    data: { ...FALLBACKS },
    status: Object.fromEntries(Object.keys(DATA_FILES).map((key) => [key, 'loading'])),
  }));
  const cancels = useDataRef({});

  // Each file updates its own sections as soon as it arrives; one failed file leaves its fallback in place.
  const load = useDataCallback((key) => {
    if (cancels.current[key]) cancels.current[key]();
    cancels.current[key] = loadJson(DATA_FILES[key], (error, value) => {
      if (!error) {
        setState((s) => ({ data: { ...s.data, [key]: value }, status: { ...s.status, [key]: 'ready' } }));
        return;
      }
      console.warn('CCAIR data:', error.message || key);
      setState((s) => ({ data: s.data, status: { ...s.status, [key]: 'failed' } }));
    });
  }, []);
  const retry = useDataCallback((keys) => {
    setState((s) => ({ data: s.data, status: { ...s.status, ...Object.fromEntries(keys.map((key) => [key, 'retrying'])) } }));
    keys.forEach(load);
  }, [load]);

  useDataEffect(() => {
    Object.keys(DATA_FILES).forEach(load);
    return () => Object.values(cancels.current).forEach((cancel) => cancel());
  }, []);

  return (
    <DataRetryCtx.Provider value={retry}>
      <DataStatusCtx.Provider value={state.status}>
        <DataCtx.Provider value={state.data}>{children}</DataCtx.Provider>
      </DataStatusCtx.Provider>
    </DataRetryCtx.Provider>
  );
}

// 'loading' while any of the files is on its way, 'failed' if any failed, otherwise 'ready'. A file being tried again
// still counts as failed here, so the headings laid out around photos.json do not switch back and forth; DataSection
// shows its loading line for it.
function useDataStatus(...keys) {
  const status = useContext(DataStatusCtx);
  if (keys.some((k) => status[k] === 'loading')) return 'loading';
  return keys.some((k) => status[k] === 'failed' || status[k] === 'retrying') ? 'failed' : 'ready';
}

// One data section: a short loading line until its files arrive, its content once they have, or a message and a "Try
// again" button if one failed. The line sits in a polite live region that stays mounted, so the change is announced.
// The button goes away while it works, so focus moves to the line; it returns to the button after another failure, and
// stays on a "Loaded" line after a success. `reserve` (a CSS height) holds that much room while loading, for a section
// tall enough that content below it would jump.
function DataSection({ needs, what, wrap, reserve, children }) {
  const files = useContext(DataStatusCtx);
  const retry = useContext(DataRetryCtx);
  const lineRef = useDataRef(null), buttonRef = useDataRef(null), asked = useDataRef(false);
  const status = needs.some((k) => files[k] === 'loading' || files[k] === 'retrying') ? 'loading'
    : needs.some((k) => files[k] === 'failed') ? 'failed' : 'ready';
  useDataEffect(() => {
    if (status === 'failed' && asked.current && document.activeElement === lineRef.current) buttonRef.current.focus({ preventScroll: true });
  }, [status]);
  const tryAgain = () => {
    asked.current = true;
    lineRef.current.focus({ preventScroll: true });
    retry(needs.filter((k) => files[k] === 'failed'));
  };
  return (
    <>
      <p ref={lineRef} tabIndex={-1} className={'data-state' + (wrap ? ' wrap' : '')} aria-live="polite" style={status === 'loading' && reserve ? { minHeight: reserve } : undefined}>
        {status === 'loading' && `Loading ${what}…`}
        {status === 'failed' && <>{`Could not load ${what}. `}<button ref={buttonRef} type="button" className="btn btn-secondary btn-sm" onClick={tryAgain}>Try again</button></>}
        {status === 'ready' && asked.current && `Loaded ${what}.`}
      </p>
      {status === 'ready' && children}
    </>
  );
}

function useData() {
  const ctx = useContext(DataCtx);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}

window.CCAIR = window.CCAIR || {};
Object.assign(window.CCAIR, { DataProvider, DataSection, useData, useDataStatus, DataCtx });
Object.assign(window, { DataProvider, DataSection, useData, useDataStatus, DataCtx });
