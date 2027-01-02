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

// One bad record in a hand-edited data file must not take the page down or print "undefined". Each file is checked once,
// here, as it loads. A record without what it cannot be shown without is left out; a bad or missing field is left off its
// record; either way a console warning names the file and the entry. A file whose top level is the wrong shape counts as
// failed to load. Fields not listed pass through untouched. The build (scripts/build-ccair.js) still fails on bad data.
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const FIELD_TYPES = {
  text: (v) => (isText(v) ? v : undefined),
  number: (v) => (isNumber(v) ? v : undefined),
  year: (v) => (Number.isInteger(Number(v)) && Number(v) > 0 && (isNumber(v) || isText(v)) ? Number(v) : undefined),
  pubType: (v) => (['journal', 'conference', 'workshop'].includes(v) ? v : undefined),
  category: (v) => (['dataset', 'benchmark', 'tool'].includes(v) ? v : undefined),
  // Lists keep their good entries.
  texts: (v) => (Array.isArray(v) ? v.filter(isText) : undefined),
  numbers: (v) => (Array.isArray(v) && v.some(isNumber) ? v.filter(isNumber) : undefined),
  links: (v) => (Array.isArray(v) ? v.filter((l) => isRecord(l) && isText(l.href) && isText(l.label)) : undefined),
};
// A rule is a field type or a nested shape. need: the record is dropped without it. want: warned when it is not there.
// may: absent or null is normal, and only a wrong value is warned about.
const need = (type) => ({ type, level: 'need' });
const want = (type) => ({ type, level: 'want' });
const may = (type) => ({ type, level: 'may' });

// The record with its bad fields removed, or null if it cannot be shown at all. The input is never changed.
function cleanRecord(value, shape, where) {
  if (!isRecord(value)) { console.warn(`CCAIR data: ${where} left out: not a record`); return null; }
  const out = { ...value };
  for (const [key, { type, level }] of Object.entries(shape)) {
    const raw = value[key];
    let good;
    if (raw !== undefined && raw !== null) good = typeof type === 'string' ? FIELD_TYPES[type](raw) : cleanRecord(raw, type, `${where}.${key}`) || undefined;
    if (Array.isArray(good) && good.length < raw.length) console.warn(`CCAIR data: ${where}: bad entry in ${key}`);
    if (good !== undefined) { out[key] = good; continue; }
    delete out[key];
    const absent = raw === undefined || raw === null || raw === '';
    if (level === 'need') { console.warn(`CCAIR data: ${where} left out: ${absent ? 'no' : 'bad'} ${key}`); return null; }
    if (level === 'want' || !absent) console.warn(`CCAIR data: ${where}: ${absent ? 'no' : 'bad'} ${key}`);
  }
  return out;
}
const cleanList = (list, shape, where) => list.map((v, i) => cleanRecord(v, shape, `${where}[${i}]`)).filter(Boolean);

const PERSON_PHOTO = { slug: need('text'), source: may('text'), credit: may('text'), alt: may('text') };
const PERSON = { name: need('text'), role: want('text'), org: may('text'), years: may('text'), dept: may('text'), synergy: may('text'),
  now: may('text'), mentoredAt: may('text'), photo: may(PERSON_PHOTO) };
const PHOTO_SIZES = { base: need('text'), widths: need('numbers'), fallbackWidths: may('numbers'), width: want('number'), height: want('number'), focal: may('text') };
const SHAPES = {
  publications: { title: need('text'), authors: want('text'), venue: want('text'), year: want('year'), type: want('pubType'), doi: may('text'), pdf: may('text') },
  resources: { title: need('text'), category: want('category'), description: want('text'), status: want('text'), tags: may('texts'), link: may('text'), linkLabel: may('text') },
  courses: { title: need('text'), code: want('text'), level: want('text'), rating: want('text') },
  news: { title: need('text'), date: want('text'), tag: want('text') },
  materials: { title: need('text'), description: need('text'), kind: want('text'), status: want('text'), cite: may('text'), doi: may('text'), links: may('links') },
};
// Files that are an object holding lists: each list and the shape of its entries.
const LISTS = {
  people: { students: PERSON, sfsScholars: PERSON, mentees: PERSON, affiliates: PERSON },
  funding: {
    grants: { name: need('text'), sponsor: want('text'), id: may('text'), role: want('text'), years: want('text') },
    awarded: { name: need('text'), role: want('text'), id: want('text') },
    collaborations: { name: need('text'), focus: want('text') },
  },
  photos: { photos: { ...PHOTO_SIZES, slot: need('text'), id: may('text'), alt: may('text'),
    mobile: may({ ...PHOTO_SIZES, media: need('text') }),
    credit: need({ author: need('text'), title: may('text'), source: may('text'), sourceUrl: may('text'), license: want('text'), licenseUrl: may('text'), changes: may('text') }) } },
  friends: { friends: { name: need('text'), id: may('text'), url: want('text'), description: may('text'), source: may('text'), retrieved: may('text'),
    logo: may({ file: need('text'), alt: may('text'), width: may('number'), height: may('number') }), wordmark: may({ name: may('text'), sub: may('text') }) } },
};
const DIRECTOR = { name: need('text'), title: want('text'), dept: want('text'), email: want('text'), areas: may('texts'), photo: may(PERSON_PHOTO) };
const PAPER_PAGE = { page: may('text'), pdf: may('text'), code: may('text'), data: may('text') };

// The checked value of one data file, or an error when its top level is not what the site reads.
function cleanData(key, value) {
  const file = DATA_FILES[key].split('/').pop();
  const wrong = () => { throw new Error(`${file} does not have the expected shape`); };
  if (SHAPES[key]) return Array.isArray(value) ? cleanList(value, SHAPES[key], file) : wrong();
  if (!isRecord(value)) return wrong();
  if (key === 'paperPages') {
    return Object.fromEntries(Object.entries(value).map(([name, v]) => [name, cleanRecord(v, PAPER_PAGE, `${file}["${name}"]`)]).filter(([, v]) => v));
  }
  const lists = Object.entries(LISTS[key]);
  if (!lists.some(([name]) => Array.isArray(value[name]))) return wrong();
  const out = { ...value };
  for (const [name, shape] of lists) {
    if (value[name] === undefined) continue;
    if (!Array.isArray(value[name])) console.warn(`CCAIR data: ${file} ${name} left out: not a list`);
    out[name] = Array.isArray(value[name]) ? cleanList(value[name], shape, `${file} ${name}`) : [];
  }
  if (key === 'people' && value.director !== undefined) out.director = cleanRecord(value.director, DIRECTOR, `${file} director`);
  // A photo or a friend with no id of its own is told apart by its slot or name; a logo with no alt text takes the name.
  if (key === 'photos') out.photos = (out.photos || []).map((p) => ({ ...p, id: p.id || p.slot }));
  if (key === 'friends') {
    out.friends = (out.friends || []).map((f) => ({ ...f, id: f.id || f.name, logo: f.logo && { ...f.logo, alt: f.logo.alt || f.name },
      wordmark: { ...f.wordmark, name: (f.wordmark && f.wordmark.name) || f.name } }));
  }
  return out;
}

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
    cancels.current[key] = loadJson(DATA_FILES[key], (loadError, raw) => {
      let error = loadError, value;
      if (!error) try { value = cleanData(key, raw); } catch (e) { error = e; }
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
  const line = status === 'loading' ? `Loading ${what}…`
    : status === 'failed' ? <>{`Could not load ${what}. `}<button ref={buttonRef} type="button" className="btn btn-secondary btn-sm" onClick={tryAgain}>Try again</button></>
      : asked.current ? `Loaded ${what}.` : null;
  return (
    <>
      <p ref={lineRef} tabIndex={-1} className={'data-state' + (wrap ? ' wrap' : '')} aria-live="polite" style={status === 'loading' && reserve ? { minHeight: reserve } : undefined}>
        {/* The words sit in their own element so the focus ring can fit them; no element at all when there are none. */}
        {line && <span>{line}</span>}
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
