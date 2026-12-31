// Burst test: many participants in one chatbot study at the same moment (a class told "go"), through the real lab
// API (router.mjs), then a reconciliation of everything stored against what each simulated participant was told.
//
//   node scripts/lab/burst.mjs [--n 80] [--turns 6] [--assign blocks|minimization] [--lag 5000] [--latency 25]
//                              [--llm-ms 400-2500] [--llm-fail 0.02] [--think 200-1500] [--dupes 0.1] [--no-hint] [--spread 3000]
//                              [--seed 1] [--json out.json]
//
// It runs in this process against an in-memory store that behaves like Netlify Blobs where it matters here: every call
// waits --latency ms, create-if-absent is atomic, and a key listing leaves out keys younger than --lag ms (the README's
// "a key listing shows keys that are about 5 seconds old"). Claude is a stub with a random reply time (--llm-ms) and a
// failure rate (--llm-fail); a failed turn is sent again, as the page does. Nothing leaves this machine and no key is used.
//
// --dupes: this share of participants sign in twice at the same moment (a double click, two tabs).
// --no-hint: the slot allocator starts from the listing every time, as on a fresh serverless instance.
//
// What it checks (exit code 1 if any fails):
//   - every participant signed up, consented, started, finished their turns and saved the chat trial;
//   - one participant record each (double sign-ins included) and, with blocks, one claimed slot each;
//   - every turn 0..turns-1 stored once, no gaps, each with model and prompt hash and no test flag, and each
//     participant's stored replies, in order, equal the replies that participant was shown;
//   - the saved trial carries the server's chat summary with the right number of turns;
//   - arm counts (blocks: within 2 of each other; minimization: reported);
//   - chat.csv has one row per turn and the arm of each row matches the participant record;
//   - error records equal the failures the stub injected, and no request failed for any other reason.
// It does not test the browser (traces), real Claude capacity, Netlify cold starts or function time limits: those
// need the production run described in the lab-concurrency note.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { handle } from '../../netlify/lib/lab/router.mjs';
import { memStore } from '../../tests/lab/memstore.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? a.concat([[x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']]) : a), []));
const N = Number(args.n || 80), TURNS = Number(args.turns || 6), ASSIGN = args.assign || 'blocks';
const LAG = Number(args.lag ?? 5000), LATENCY = Number(args.latency ?? 25), FAIL = Number(args['llm-fail'] ?? 0.02);
const range = (s, d) => { const [a, b] = String(s || d).split('-').map(Number); return [a, b ?? a]; };
const LLM = range(args['llm-ms'], '400-2500'), THINK = range(args.think, '200-1500'), DUPES = Number(args.dupes ?? 0.1);
let seed = Number(args.seed || 1);
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const between = ([a, b]) => a + Math.floor(rand() * (b - a + 1));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const OWNER = 'burst-owner-key-0123456789abcdef', STUDY = 'burst-chat';

// ---------- a Blobs-like store: latency, atomic create-if-absent, lagging listings ----------
const stores = new Map();
const getStore = ({ name }) => {
  if (!stores.has(name)) {
    const m = memStore({ latency: LATENCY, name }), born = new Map();
    const mark = k => { if (!born.has(k)) born.set(k, Date.now()); };
    stores.set(name, {
      get: async k => m.get(k),
      setJSON: async (k, v, o = {}) => {
        if (o.onlyIfNew || o.onlyIfMatch) { const ok = await m.setIf(k, v, o.onlyIfNew ? { onlyIfNew: true } : { etag: o.onlyIfMatch }); if (ok) mark(k); return { modified: ok }; }
        await m.set(k, v); mark(k); return { modified: true };
      },
      delete: async k => { born.delete(k); return m.delete(k); },
      list: ({ prefix }) => ({ async *[Symbol.asyncIterator]() { const now = Date.now(); yield { blobs: (await m.list(prefix)).filter(k => now - (born.get(k) ?? 0) >= LAG).map(key => ({ key })) }; } }),
      getWithMetadata: async k => { const r = await m.getMeta(k); return r ? { data: r.data, etag: r.etag } : null; },
    });
  }
  return stores.get(name);
};

// ---------- Claude stub ----------
const injected = { fail: 0, calls: 0 };
const fetchImpl = async (url, init) => {
  if (new URL(url).hostname !== 'api.anthropic.com') throw new Error('unexpected request to ' + url);
  const body = JSON.parse(init.body); injected.calls++;
  await sleep(between(LLM));
  if (rand() < FAIL) { injected.fail++; return new Response('{"type":"error","error":{"type":"overloaded_error"}}', { status: 529 }); }
  return Response.json({ content: [{ type: 'text', text: `Reply ${injected.calls} to: ${body.messages.at(-1).content}` }], stop_reason: 'end_turn', model: body.model || 'stub-model' });
};

// ---------- the API, with per-route timing ----------
const timings = {}, unexpected = [];
const env = { LAB_ADMIN_KEY: OWNER, ANTHROPIC_API_KEY: 'stub', LAB_CHAT_MODEL: 'stub-model-2027' };
// The chatbot reads the process environment and the global fetch (as on Netlify), so the stub goes in there, in this process only.
for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|ELEVENLABS|LAB_)/.test(k)) delete process.env[k];
Object.assign(process.env, env); globalThis.fetch = fetchImpl;
if (args['no-hint']) process.env.LAB_SLOT_HINT = 'off';
async function call(path, { body, key, token, ip = '10.0.0.7', route = path.split('/').pop() } = {}) {
  const headers = { 'content-type': 'application/json', 'x-nf-client-connection-ip': ip };
  if (key) headers['x-admin-key'] = key;
  const t0 = performance.now();
  const res = await handle(new Request('https://bampel.test' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify({ ...body, ...(token ? { token } : {}) }) : undefined }), { getStore, env, fetch: fetchImpl });
  (timings[route] ||= []).push(performance.now() - t0);
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 200)}`); return r.json; };
const A = `/api/lab/${STUDY}/admin/`, P = `/api/lab/${STUDY}/`;

// ---------- set up the study as a researcher would ----------
ok(await call('/api/lab/_lab/create', { key: OWNER, body: { id: STUDY, name: 'Burst test', template: 'chatbot-empathy' } }), 'create study');
const cur = ok(await call(A + 'content', { key: OWNER }), 'read content');
const content = Object.fromEntries(Object.entries(cur).filter(([k]) => !k.startsWith('_') && k !== 'locked'));
content.enrollment = { ...content.enrollment, open: true, domains: ['class.example.edu'], verifyEmail: false };
content.chat = { ...content.chat, minTurns: Math.min(TURNS, content.chat.maxTurns), maxTurns: Math.max(TURNS, content.chat.minTurns || 1) };
if (ASSIGN === 'blocks') content.design = { ...content.design, randomization: { method: 'blocks', blockSize: 2 * content.design.conditions.length, seed: 'burst-' + (args.seed || 1) } };
const hist = ok(await call(A + 'content-history', { key: OWNER }), 'history');
const base = Array.isArray(hist) ? Math.max(0, ...hist.map(v => v.version || 0)) : (hist.versions || []).reduce((m, v) => Math.max(m, v.version || 0), 0);
const saved = await call(A + 'content-save', { key: OWNER, body: { content, baseVersion: base } });
if (!saved.json || !saved.json.ok) throw new Error('content-save: ' + saved.text.slice(0, 400));
ok(await call(A + 'seal-set', { key: OWNER, body: { allowUnsealed: true, confirm: 'NO KEY' } }), 'allow sign-ups without a key (in-memory test only)');
const ARMS = content.design.conditions.map(x => x.id);

// ---------- one participant ----------
async function participant(i) {
  const me = { i, email: `student${String(i).padStart(3, '0')}@class.example.edu`, shown: [], retries: 0 };
  me.dupe = rand() < DUPES;
  const logins = await Promise.all(Array.from({ length: me.dupe ? 2 : 1 }, () => call(P + 'login', { body: { email: me.email, confirm: true } })));
  const lg = ok(logins[0], `login ${i}`); if (me.dupe) ok(logins[1], `second login ${i}`);
  me.token = lg.token;
  ok(await call(P + 'consent', { token: me.token, body: { agree: true } }), `consent ${i}`);
  let plan = ok(await call(P + 'session', { token: me.token, body: {} }), `session ${i}`);
  if (plan.surveyPre && plan.surveyPre.length && !plan.preDone) {
    const answers = Object.fromEntries(plan.surveyPre.filter(q => q.type === 'scale').map(q => [q.id, 4]));
    ok(await call(P + 'survey', { token: me.token, body: { session: plan.session || 1, kind: 'pre', data: { answers } } }), `pre-survey ${i}`);
    plan = ok(await call(P + 'session', { token: me.token, body: {} }), `session again ${i}`);
  }
  me.session = plan.session || 1;
  for (let seq = 0; seq < TURNS; seq++) {
    await sleep(between(THINK));
    const text = `Student ${i} message ${seq}: the registration hold is stressing me out.`;
    for (let attempt = 0; ; attempt++) {
      const r = await call(P + 'chat/turn', { token: me.token, route: 'chat/turn', body: { session: me.session, index: 0, seq, text } });
      if (r.status === 503 && r.json && r.json.error === 'reply_failed' && attempt < 5) { me.retries++; await sleep(300); continue; }
      const t = ok(r, `turn ${i}/${seq}`); me.shown.push(t.bot); break;
    }
  }
  ok(await call(P + 'trial', { token: me.token, body: { session: me.session, index: 0, data: { answers: {}, rtMs: 1000, chat: { ended: 'user', chatMs: 60000 } } } }), `trial ${i}`);
  return me;
}

// ---------- the burst ----------
console.log(`burst: ${N} participants, ${TURNS} turns each, assignment=${ASSIGN}, listing lag ${LAG} ms, store latency ${LATENCY} ms, Claude ${LLM.join('-')} ms, failure rate ${FAIL}`);
const t0 = Date.now();
const SPREAD = Number(args.spread ?? 3000);   // arrivals spread over this many ms; 0 = everyone at the same instant
const results = await Promise.allSettled(Array.from({ length: N }, (_, i) => sleep(SPREAD ? between([0, SPREAD]) : 0).then(() => participant(i))));
const wall = (Date.now() - t0) / 1000;
const people = results.filter(r => r.status === 'fulfilled').map(r => r.value);
for (const r of results) if (r.status === 'rejected') unexpected.push(String(r.reason && r.reason.message || r.reason));

// ---------- reconcile against the store ----------
await sleep(LAG + 50);   // let listings catch up before counting
const registry = await (async () => { for (const [name, s] of stores) { const keys = []; for await (const p of s.list({ prefix: 'participants/' })) keys.push(...p.blobs.map(b => b.key)); if (keys.length) return { name, s, keys }; } return null; })();
const S = registry.s, listAll = async prefix => { const k = []; for await (const p of S.list({ prefix })) k.push(...p.blobs.map(b => b.key)); return k; };
const problems = [];
const pkeys = await listAll('participants/');
if (pkeys.length !== N) problems.push(`participant records: ${pkeys.length}, expected ${N}`);
const records = await Promise.all(pkeys.map(k => S.get(k)));
const byCondition = Object.fromEntries(ARMS.map(a => [a, records.filter(p => p.condition === a).length]));
const spread = Math.max(...Object.values(byCondition)) - Math.min(...Object.values(byCondition));
if (ASSIGN === 'blocks' && spread > 2) problems.push(`arm spread ${spread} > 2 with permuted blocks`);
let turnsStored = 0;
for (const r of records) if (!ARMS.includes(r.condition)) problems.push(`${r.code}: no arm (${r.condition})`);   // the page is never told its arm (blinding)
const chatKeys = await listAll('chats/');
const turns = await Promise.all(chatKeys.map(async k => ({ k, v: await S.get(k) })));
turnsStored = turns.length;
if (turnsStored !== people.length * TURNS) problems.push(`turns stored: ${turnsStored}, expected ${people.length * TURNS}`);
const byTag = new Map();
for (const t of turns) { const tag = t.k.slice(6, t.k.lastIndexOf('/')); (byTag.get(tag) || byTag.set(tag, []).get(tag)).push(t.v); }
for (const [tag, list] of byTag) {
  const seqs = list.map(t => t.seq).sort((a, b) => a - b);
  if (seqs.join() !== Array.from({ length: TURNS }, (_, i) => i).join()) problems.push(`${tag}: turns ${seqs.join(',')}`);
  for (const t of list) {
    if (!t.model || !t.promptHash) problems.push(`${tag}/${t.seq}: model or prompt hash missing`);
    if (t.test) problems.push(`${tag}/${t.seq}: flagged test`);
  }
}
// each participant's stored replies, in order, equal what that participant was shown
for (const me of people) {
  const mine = [...byTag].filter(([, list]) => list.every(t => String(t.user).startsWith(`Student ${me.i} message`)));
  if (mine.length !== 1) { problems.push(`participant ${me.i}: ${mine.length} conversations`); continue; }
  const stored = mine[0][1].sort((a, b) => a.seq - b.seq).map(t => t.bot);
  if (JSON.stringify(stored) !== JSON.stringify(me.shown)) problems.push(`participant ${me.i}: stored replies differ from those shown`);
}
// the saved trial carries the server's chat summary
for (const r of records) {
  const tr = await S.get(`data/${r.code}/s1/t0`), sum = tr && (tr.chatServer || (tr.data && tr.data.chatServer));
  if (!tr) problems.push(`${r.code}: no saved trial`);
  else if (!sum || sum.turns !== TURNS) problems.push(`${r.code}: chat summary says ${sum && sum.turns} turns`);
}
if (ASSIGN === 'blocks') { const slots = await listAll('alloc-arm/'); if (slots.length !== N) problems.push(`slots claimed ${slots.length}, participants ${N}`); }
// what each participant was shown equals what is stored
const shownAll = new Set(people.flatMap(p => p.shown)), storedAll = new Set(turns.map(t => t.v.bot));
for (const b of shownAll) if (!storedAll.has(b)) problems.push(`a reply shown to a participant is not stored: ${b.slice(0, 60)}`);
if (shownAll.size !== storedAll.size) problems.push(`replies shown ${shownAll.size} vs stored ${storedAll.size}`);
const errKeys = await listAll('chaterr/');
if (errKeys.length !== injected.fail) problems.push(`error records ${errKeys.length}, injected failures ${injected.fail}`);
const csv = await call(A + 'chat.csv', { key: OWNER, route: 'chat.csv' });
const parseCsv = t => { const out = []; let row = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const ch = t[i];
  if (q) { if (ch === '"' && t[i + 1] === '"') { f += '"'; i++; } else if (ch === '"') q = false; else f += ch; }
  else if (ch === '"') q = true; else if (ch === ',') { row.push(f); f = ''; } else if (ch === '\n') { row.push(f); out.push(row); row = []; f = ''; } else if (ch !== '\r') f += ch; }
  if (f || row.length) { row.push(f); out.push(row); } return out; };
const table = parseCsv(csv.text.trim()), head = table[0], rows = table.length - 1;
if (rows !== turnsStored) problems.push(`chat.csv rows ${rows}, turns stored ${turnsStored}`);
const armOf = Object.fromEntries(records.map(r => [r.code, r.condition])), ci = head.indexOf('code'), ki = head.indexOf('condition');
const wrongArm = table.slice(1).filter(r => armOf[r[ci]] !== r[ki]).length;
if (wrongArm) problems.push(`chat.csv: ${wrongArm} rows whose arm differs from the participant record`);
problems.push(...unexpected.map(u => 'request failed: ' + u));

// ---------- report ----------
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const lat = Object.fromEntries(Object.entries(timings).filter(([k]) => ['login', 'consent', 'session', 'chat/turn', 'trial'].includes(k))
  .map(([k, a]) => [k, { n: a.length, p50: Math.round(pct(a, 0.5)), p95: Math.round(pct(a, 0.95)), p99: Math.round(pct(a, 0.99)), max: Math.round(Math.max(...a)) }]));
const out = { n: N, turns: TURNS, assign: ASSIGN, spreadMs: SPREAD, lagMs: LAG, storeLatencyMs: LATENCY, llmMs: LLM, llmFailRate: FAIL, wallSeconds: wall,
  completed: people.length, doubleSignIns: people.filter(p => p.dupe).length, slotHint: !args['no-hint'], arms: byCondition, armSpread: spread, turnsStored, chatCsvRows: rows, injectedFailures: injected.fail,
  errorRecords: errKeys.length, retries: people.reduce((a, p) => a + p.retries, 0), latencyMs: lat, problems };
console.log(JSON.stringify(out, null, 2));
if (args.json) writeFileSync(args.json, JSON.stringify(out, null, 2));
console.log(problems.length ? `FAIL: ${problems.length} problem(s)` : 'PASS: every record reconciles');
process.exit(problems.length ? 1 : 0);
