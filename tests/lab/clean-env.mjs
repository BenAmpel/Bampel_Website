// The environment each lab test file runs in. The Netlify build runs the tests with the site's production settings present
// (LAB_DATA_KEY, the speech service, API keys), and tests that expect them to be unset failed there. Only the names below
// pass through, so a setting added later never reaches a test, and no test can use a live key or service.
const KEEP = new Set(['PATH', 'HOME', 'USER', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'TZ', 'CI', 'SystemRoot', 'LAB_PYTHON']);
export const cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => KEEP.has(k) || k.startsWith('LC_')));
