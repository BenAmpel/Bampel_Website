// CCAIR Behavioral Lab: HTTP routes for every study.
//   /api/lab/{study}/{route}   participant and admin routes for one study
//   /api/vc/{route}            the same, for the built-in verification study (original URLs)
//   /api/lab/_lab/{route}      lab-level routes: list, create, and update studies
// Participant routes need a token from login. Admin routes need either a key in the x-admin-key header (the
// lab owner key LAB_ADMIN_KEY or VC_ADMIN_KEY, or a team key for that study) or a researcher session in the
// Authorization header ("Bearer <token>", from /api/lab/_lab/auth/signin; its role for the study comes from the
// account's studyRoles, and a lab owner account is owner everywhere). Each route has a minimum role (NEED).
// The two kinds of token are different formats signed with different secrets, so neither works in the other's place.
import { blobsStore, getMany as E_getMany } from './store.mjs';
import * as E from './engine.mjs';
import * as content from './content.mjs';
import * as admin from './admin.mjs';
import * as backup from './backup.mjs';
import * as acc from './accounts.mjs';
import { runSelfTest } from './selftest.mjs';
import { launchChecklist, isReady } from './checklist.mjs';
import { getStudy, listStudies, createStudy, updateStudy, deleteStudy, typeFor } from './registry.mjs';
import { TYPES } from './types/index.mjs';
import { importSurvey, ImportError } from './import/index.mjs';
import { templateList } from './templates.mjs';
import * as recruit from './recruit.mjs';
import { exportDesign, importDesign, cloneStudy } from './studyfile.mjs';
import { buildCodebook, codebookCsv, codebookMarkdown, dropTraces } from './codebook.mjs';
import { wideRows, WIDE_FIRST } from './wide.mjs';
import { integrityReport } from './integrity.mjs';
import { saveChecks, LANGUAGES } from './envcheck.mjs';
import { catalogFor } from './measures.mjs';
import { saveDq } from './quality.mjs';
import { buildBundle } from './bundle.mjs';
import { failureCount, recordFailure, clientIp } from './limits.mjs';
import { sealInfo, checkPublicKey, setSealKey, setRequireBrowser, publicSeal } from './seal.mjs';
import { mailerFor } from './mail.mjs';
import { recordError } from './alerts.mjs';

// Arm names by id, so admin pages can show "Practice with feedback (arm3)" instead of the bare id.
const armLabels = c => Object.fromEntries((Array.isArray(c?.design?.conditions) ? c.design.conditions : []).filter(x => x && typeof x.id === 'string' && typeof x.label === 'string' && x.label.trim()).map(x => [x.id, x.label.trim()]));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
// A viewer reads the study's content but cannot change it, so the codes that open the study (its access code) or
// that a panel accepts as proof of completion are blanked for them, as in design.json (studyfile.mjs, exportDesign).
const redactedEnrollment = en => !en ? en : { ...en, ...(en.passcode ? { passcode: '' } : {}),
  ...(en.panel ? { panel: { ...en.panel, ...Object.fromEntries(['completionCode', 'screenOutCode', 'returnCode'].filter(k => en.panel[k]).map(k => [k, ''])) } } : {}) };
const csv = (text, name) => new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
const reply = r => r && r.error ? json(r, r.status || 400) : json(r);
// Wrong owner keys are counted per address (hashed) in the registry store; a request with no key header is never counted.
const KEY_WINDOW_MS = 15 * 60000, KEY_FAIL_LIMIT = 20;
const keyAttemptsOver = (registry, req, now) => (req.headers.get('x-admin-key') ? failureCount(registry, 'adminkey-try/', clientIp(req), now, KEY_WINDOW_MS).then(n => n >= KEY_FAIL_LIMIT) : false);
const noteKeyFailure = (registry, req, now) => (req.headers.get('x-admin-key') ? recordFailure(registry, 'adminkey-try/', clientIp(req), now, KEY_WINDOW_MS) : null);
const TOO_MANY = () => json({ error: 'too_many_tries', hint: 'Too many wrong keys from this address. Wait 15 minutes and try again.' }, 429);
const MAX_BODY = 4_000_000;
const MAX_IMPORT_BODY = 8_000_000;   // a survey file as JSON text (an .xlsx is base64); Netlify itself caps a request near 6 MB

const NEED = {
  me: 'viewer', participants: 'viewer', codes: 'viewer', 'design.json': 'viewer', 'codebook.csv': 'viewer', 'codebook.md': 'viewer', 'export-wide.csv': 'viewer', 'bundle.zip': 'viewer', 'export.csv': 'viewer', 'export-surveys.csv': 'viewer', 'export.json': 'viewer', rows: 'viewer', records: 'viewer', raw: 'viewer',
  content: 'viewer', 'content-history': 'viewer', checklist: 'viewer',
  'content-save': 'editor', 'content-restore': 'editor', import: 'editor', preview: 'editor',
  roster: 'manager', lookup: 'manager', 'credit.csv': 'manager', integrity: 'manager', create: 'manager', 'set-test': 'manager',
  delete: 'owner', 'delete-test': 'owner', 'structure-reset': 'owner', 'self-test': 'owner', 'backup-status': 'owner', 'backup-run': 'owner', 'backup-part': 'owner',
  team: 'owner', 'team-add': 'owner', 'team-remove': 'owner', activity: 'owner',
  seal: 'viewer', 'seal-set': 'owner', members: 'owner', 'member-set': 'owner', 'mail-on': 'owner'   // the study's public key for sealed fields (seal.mjs); the private key never comes here
};

// The facts the launch checklist reads from a study's store (checklist.mjs). A few single reads and one short list, no participant scan.
async function checklistFacts(S, c) {
  const info = await sealInfo(S.store), required = !!(await S.store.get('meta/key-required'));
  const previewed = {};
  for (const k of await S.store.list('meta/previewed/')) previewed[k.slice('meta/previewed/'.length)] = (await S.store.get(k) || {}).at || true;
  return { sealed: !!info.enabled, keyRequired: required, unsealedOk: !required && !!(await S.store.get('meta/unsealed-ok')),
    conditions: S.type.conditionsOf(c), previewed, selfTest: await S.store.get('meta/selftests') };
}
async function checklistFor(S) {
  const c = await content.getContent(S.store, S.type), items = launchChecklist(S, c, await checklistFacts(S, c));
  return { items, ready: isReady(items) };
}

export async function handle(req, { getStore, env, now, fetch: fetchImpl = globalThis.fetch }) {
  const clock = typeof now === 'function' ? now : Date.now;   // tests inject a clock
  const url = new URL(req.url);
  const mail = mailerFor(env, fetchImpl, url.origin);   // outbound email (mail.mjs); does nothing until LAB_MAIL_* are set
  const ownerKey = env.LAB_ADMIN_KEY || env.VC_ADMIN_KEY || '';
  let studyId, route;
  if (url.pathname.startsWith('/api/vc/')) { studyId = 'verification'; route = url.pathname.slice(8); }
  else { const m = url.pathname.match(/^\/api\/lab\/([^/]+)\/?(.*)$/); if (!m) return json({ error: 'not_found' }, 404); studyId = m[1]; route = m[2]; }

  let body = {};
  if (req.method === 'POST') {
    const limit = /\/admin\/import$/.test(url.pathname) ? MAX_IMPORT_BODY : MAX_BODY;
    if (Number(req.headers.get('content-length') || 0) > limit) return json({ error: 'too_large', hint: limit === MAX_IMPORT_BODY ? 'This file is too large to import (the limit is about 5 MB).' : undefined }, 413);
    const text = await req.text();
    if (text.length > limit) return json({ error: 'too_large', hint: limit === MAX_IMPORT_BODY ? 'This file is too large to import (the limit is about 5 MB).' : undefined }, 413);
    try { body = JSON.parse(text || '{}'); } catch { return json({ error: 'bad_json' }, 400); }
  }
  const registry = blobsStore(getStore, 'lab-registry');

  try {
    if (studyId === '_lab') return await labRoute(route, req, body, { registry, getStore, ownerKey, clock, mail });

    const study = await getStudy(registry, studyId);
    if (!study) return json({ error: 'no_study' }, 404);
    const type = typeFor(study);
    const S = { store: blobsStore(getStore, study.storeName), type, study };
    const backupStore = () => blobsStore(getStore, study.backupName);

    if (route === 'content') { const c = await content.getContent(S.store, type); return json({ ...content.publicContent(c, type, study), seal: await publicSeal(S.store, c) }); }   // seal: the public key, for sealing in the browser
    // Stimulus files a researcher uploaded (audio, video, images), public like any page asset. Random names, so
    // a file name never hints at a condition or an answer. Range requests let browsers seek (Safari needs them).
    const fm = route.match(/^file\/(f-[0-9a-f]{12}\.[a-z0-9]{2,4})$/);
    if (fm && (req.method === 'GET' || req.method === 'HEAD')) return await serveFile(S.store, fm[1], req);
    if (route === 'login') { const pass = body.passcode != null ? { passcode: String(body.passcode) } : {};
      return reply(await E.login(S, body.email != null ? { email: body.email, confirm: body.confirm === true, emailCode: body.emailCode, ...pass } : body.panelId != null ? { panelId: body.panelId, panelMeta: { study: body.panelStudy, session: body.panelSession }, ...pass } : body.code != null ? { code: body.code, ...pass } : pass, clock(), { ip: clientIp(req), mail })); }
    if (['resume', 'consent', 'session', 'view', 'trial', 'survey', 'handoff', 'withdraw', 'checks', 'dq'].includes(route)) {
      const pid = await E.verifyToken(S, body.token);
      if (!pid) return json({ error: 'expired' }, 401);
      const idx = body.index === 'practice' ? 'practice' : Number(body.index);
      switch (route) {
        case 'resume': return reply(await E.resume(S, pid));
        case 'consent': return reply(await E.consent(S, pid, body.agree === true, Date.now(), { recording: typeof body.recording === 'boolean' ? body.recording : undefined, measures: body.measures }));
        case 'session': {
          const r = await E.startSession(S, pid, Date.now(), { embedded: body.embedded });
          // setup checks already saved for this session (a reload goes straight on)
          if (!r.error && await S.store.get(`data/${pid}/s${r.session}/checks`)) r.checksDone = true;
          return reply(r);
        }
        case 'view': return reply(await E.viewTrial(S, pid, Number(body.session), idx));
        case 'trial': return reply(await E.saveTrial(S, pid, Number(body.session), idx, body.data));
        case 'survey': return reply(await E.saveSurvey(S, pid, Number(body.session), body.kind, body.data, Date.now(), { pages: body.pages }));
        case 'dq': return reply(await saveDq(S, E, pid, Number(body.session), body.data));   // data-quality signals (quality.mjs)
        case 'checks': return reply(await saveChecks(S, E, pid, Number(body.session), body.data, (await content.getContent(S.store, type)).environment));   // setup checks (envcheck.mjs)
        case 'withdraw': { const r = await recruit.markReturned(S, pid); if (r.error) return reply(r); }   // then the returned code, as for handoff
        // falls through
        case 'handoff': {   // the code and redirect for the outcome this participant has reached (none while the study goes on)
          const p = await E.loadParticipant(S, pid), c = await content.getContent(S.store, type);
          if (!p) return json({ error: 'expired' }, 401);
          return json(await recruit.handoff(S, p, (await E.resume(S, pid)).status || {}, c.enrollment.panel, await E.panelIdFor(S, p.code, body.panelId)));
        }
      }
    }

    // Routes a study type adds for participants (type.routes, for example 'game/poll'); same token as the engine routes.
    if (type.routes && Object.hasOwn(type.routes, route)) {
      if (req.method !== 'POST') return json({ error: 'post_required' }, 405);
      const pid = await E.verifyToken(S, body.token);
      if (!pid) return json({ error: 'expired' }, 401);
      return reply(await type.routes[route](S, pid, body, clock()));
    }

    if (route.startsWith('admin/')) {
      const bearer = acc.bearerOf(req);
      let session = null;
      if (bearer) { session = await acc.sessionAccount(registry, bearer, clock()); if (!session) return json({ error: 'session_expired', hint: 'Your sign-in expired. Sign in again.' }, 401); }
      else if (!ownerKey) return json({ error: 'admin_disabled', hint: 'Set LAB_ADMIN_KEY (16+ characters) in Netlify environment variables.' }, 503);
      if (!session && await keyAttemptsOver(registry, req, clock())) return TOO_MANY();
      const who = await admin.authAdmin(S.store, req.headers.get('x-admin-key'), ownerKey, clock(), { account: session && session.account, studyId: study.id });
      if (!who) { if (!session) await noteKeyFailure(registry, req, clock()); return json({ error: 'forbidden' }, 403); }
      const action = route.slice(6), typeRoute = type.adminRoutes && Object.hasOwn(type.adminRoutes, action) ? type.adminRoutes[action] : null, need = NEED[action] || (typeRoute && typeRoute.need);
      if (!need) return json({ error: 'not_found' }, 404);
      if (!admin.can(who.role, need)) return json({ error: 'not_allowed', need }, 403);
      // Admin routes a study type adds (type.adminRoutes: { need, post?, handler }); a result with csv is sent as a download.
      if (typeRoute) {
        if (typeRoute.post && req.method !== 'POST') return json({ error: 'post_required' }, 405);
        const r = await typeRoute.handler(S, { body, url, who, now: clock(), audit: (a, d) => admin.audit(S.store, who, a, d) });
        return r && r.csv != null ? csv(r.csv, r.filename || `${study.id}.csv`) : reply(r);
      }
      const list = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(x => String(x).trim()).filter(Boolean).slice(0, 2000);
      const gap = body.gapDays == null || body.gapDays === '' ? undefined : Number(body.gapDays);
      if (gap !== undefined && !(Number.isInteger(gap) && gap >= 0 && gap <= 60)) return json({ error: 'bad_gap', hint: 'Gap days must be a whole number from 0 to 60.' }, 400);
      // Batched exports: the admin page asks for a few participants per request.
      const noTraces = url.searchParams.get('traces') === '0';   // answers only: no TraceLab measures (codebook.mjs, TRACE_COLUMNS)
      const codes = (url.searchParams.get('codes') || '').split(',').filter(x => E.PID_RE.test(x) || /^[A-Z]{2}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(x)).slice(0, 25);
      const c = await content.getContent(S.store, type);

      switch (action) {
        case 'me': {
          // live: a real person has signed up (E.hasRealSignup), for the page's Draft / Live line and first tab. Left out
          // if it cannot be read, so the page still opens. locked: the same structure-lock check as the content route.
          let live; try { live = await E.hasRealSignup(S); } catch (e) { console.error('me: live', e); }
          const locked = !!(type.structureOf && await S.store.get('lock/structure'));
          return json({ name: who.name, role: who.role, roles: admin.ROLE_INFO, study: { id: study.id, name: study.name, type: type.id, typeLabel: type.label, paths: study.paths }, conditions: type.conditionsOf(c), armLabels: armLabels(c),
            locked, ...(typeof live === 'boolean' ? { live } : {}) });
        }
        case 'participants': return json(await E.listParticipants(S));
        case 'checklist': return json(await checklistFor(S));   // "Ready to launch" (checklist.mjs); booleans and plain text only, no codes
        // The integrity report (integrity.mjs): reasons worth a look, per person and per pair. Each view is in the activity log.
        case 'integrity': {
          const r = await integrityReport(S, c, { includeTest: url.searchParams.get('test') === '1' });
          await admin.audit(S.store, who, 'integrity.view', `${r.counts.withReasons} of ${r.counts.people} with reasons, ${r.counts.pairs} pairs`);
          return json(r);
        }
        case 'codes': return json(await E.exportCodes(S));   // the export's list of participants (exportCodes)
        case 'export.json': return json(await E.exportRecords(S));
        case 'design.json': return json(await exportDesign(S));
        case 'codebook.csv': return csv(codebookCsv(buildCodebook(S, c)), `${study.id}_codebook_v${c.version || 0}.csv`);
        case 'codebook.md': return new Response(codebookMarkdown(buildCodebook(S, c), { study, type, version: c.version || 0 }), { headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${study.id}_codebook_v${c.version || 0}.md"`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
        case 'bundle.zip': {   // reproducibility bundle (bundle.mjs): design, codebook, platform version; no participant data
          const b = await buildBundle(S);
          await admin.audit(S.store, who, 'bundle.download', `${b.name} (${b.files.length} files)`);
          return new Response(b.bytes, { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${b.name}"`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
        }
        case 'export-wide.csv': { const w = wideRows(S, await E.exportRecords(S), c); return csv(E.toCsv(noTraces ? dropTraces(w, 'wide') : w, WIDE_FIRST), `${study.id}_wide${noTraces ? '_answers' : ''}.csv`); }
        case 'export.csv': return csv(noTraces ? E.toCsv(dropTraces(await E.exportRows(S, 'trials', null), 'trials'), E.FIRST_COLUMNS) : await E.exportCsv(S), `${study.id}_trials${noTraces ? '_answers' : ''}.csv`);
        case 'export-surveys.csv': return csv(await E.exportSurveyCsv(S), `${study.id}_surveys.csv`);
        case 'credit.csv': return csv(await E.exportCredit(S), `${study.id}_extra_credit.csv`);
        case 'rows': {
          const kind = url.searchParams.get('kind');
          if (kind === 'wide') { const w = wideRows(S, await E.exportRecords(S, codes.length ? codes : ['none']), c); return json(noTraces ? dropTraces(w, 'wide') : w); }   // one row per participant
          if (kind === 'trials' && noTraces) return json(dropTraces(await E.exportRows(S, 'trials', codes.length ? codes : ['none']), 'trials'));
          if (kind === 'events') return json(codes.length === 1 ? await E.rawEventRows(S, codes[0]) : { error: 'one_code' });   // raw events, one row each (one participant per request: logs are large)
          return json(await E.exportRows(S, kind === 'surveys' ? 'surveys' : 'trials', codes.length ? codes : ['none']));
        }
        case 'records': return json(await E.exportRecords(S, codes.length ? codes : ['none']));
        case 'raw': return json(codes.length === 1 ? await E.exportRaw(S, codes[0]) : { error: 'one_code' });
        case 'content': return json({ ...c, ...(admin.can(who.role, 'editor') ? {} : { enrollment: redactedEnrollment(c.enrollment) }), ...(type.structureOf && await S.store.get('lock/structure') ? { locked: true } : {}), _textFields: content.textFieldsFor(type), _meta: type.editorMeta ? type.editorMeta() : {}, _type: type.id,
          _conditions: type.conditionsOf(c), _surveyRules: type.surveyRules || [], _questionTypes: content.QUESTION_TYPES, _panelPresets: recruit.presetList(), _languages: LANGUAGES, _measures: catalogFor(type.id) });
        case 'content-history': return json(await content.contentHistory(S.store));
        case 'team': return json(await admin.listMembers(S.store));
        case 'seal': {
          const info = await sealInfo(S.store), required = !!(await S.store.get('meta/key-required')), ok = !required && !!(await S.store.get('meta/unsealed-ok'));
          return json({ ...info, unsealedOk: ok, ...(info.enabled || ok || required ? {} : { live: !!(await E.hasRealSignup(S)) }) });   // live: only asked when it matters
        }
        case 'members': return json(await acc.studyTeam(registry, study.id));   // researcher accounts with a role here
        case 'mail-on': return json({ configured: !!(mail && mail.configured) });   // the Team tab says whether invitations are emailed
        case 'activity': return json(await admin.auditLog(S.store));
        case 'backup-status': return json({ ...(await backup.backupStatus(backupStore())), lastDownloadAt: ((await S.store.get('meta/last-download')) || {}).at || null });
        case 'backup-part': {
          const part = url.searchParams.get('part');
          if (part === 'people') {
            const recs = await E.exportRecords(S, codes.length ? codes : ['none']);
            const contacts = (await E_getMany(S.store, codes.map(x => `contact/${x}`))).map(([k, v]) => v ? { code: k.slice(8), ...v } : null).filter(Boolean);
            const plans = (await E_getMany(S.store, (await Promise.all(codes.map(x => S.store.list(`plans/${x}/`)))).flat())).map(([key, v]) => ({ key, ...v }));
            const extras = type.backupExtras ? await type.backupExtras(S, codes) : [];   // a study type's own per-participant state (the game: matches, payment draws, external IDs)
            return json({ ...recs, contacts, plans, extras });
          }
          if (part === 'history') {
            const keys = (await S.store.list('content/history/')).sort(), page = Math.max(0, Number(url.searchParams.get('page')) || 0);
            const vals = await E_getMany(S.store, keys.slice(page * 10, page * 10 + 10));
            return json({ total: keys.length, entries: vals.filter(([, v]) => v != null).map(([key, value]) => ({ key, value })) });
          }
          if (part === 'meta') {   // the last part of "Download complete backup": note when, for the weekly reminder (alerts.mjs)
            await S.store.set('meta/last-download', { at: clock(), by: who.name });
            const keys = (await Promise.all(['content/current', 'cond/', 'cond-test/', 'consent/'].map(p => S.store.list(p)))).flat().filter(k => !k.startsWith('content/history/'));
            const vals = await E_getMany(S.store, keys);
            return json({ study: study.id, type: type.id, exportedAt: new Date().toISOString(), entries: vals.filter(([, v]) => v != null).map(([key, value]) => ({ key, value })),
              team: await admin.listMembers(S.store), activity: await admin.auditLog(S.store, 5000) });
          }
          return json({ error: 'bad_part' }, 400);
        }
      }
      if (req.method !== 'POST') return json({ error: 'post_required' }, 405);
      switch (action) {
        case 'content-save': {
          const r = await content.saveContent(S.store, type, body.content, who.name, body.baseVersion);
          if (r.ok) await admin.audit(S.store, who, 'content.save', `version ${r.version}${body.note ? ': ' + body.note : ''}`);
          return reply(r);
        }
        case 'import': {   // preview only: nothing is saved; the admin page loads the result into its draft and the normal save makes a version
          if (type.id !== 'vignettes') return json({ error: 'import_not_supported', hint: `Survey import works for studies of the type "${TYPES.vignettes.label}". This study's type is "${type.label}", which has no survey content to replace.` }, 400);
          try {
            const r = importSurvey(body);
            await admin.audit(S.store, who, 'survey.import_preview', `survey import previewed: ${r.report.detected}, ${r.report.counts.questions} questions${r.report.filename ? ' (' + r.report.filename.replace(/[^\w. -]/g, '').slice(0, 60) + ')' : ''}`);
            return json(r);
          } catch (e) { if (e instanceof ImportError) return json({ error: 'import_failed', hint: e.userMessage }, 400); throw e; }
        }
        case 'structure-reset': {
          const r = await content.resetStructure(S.store);
          if (r.ok) await admin.audit(S.store, who, 'structure.reset', `structure unlocked${r.slots ? `, ${r.slots} allocation slots cleared` : ''}`);
          return reply(r);
        }
        case 'content-restore': {
          const r = await content.restoreContent(S.store, type, Number(body.version), who.name);
          if (r.ok) await admin.audit(S.store, who, 'content.restore', `version ${body.version} restored as version ${r.version}`);
          return reply(r);
        }
        case 'roster': {
          const r = await E.addRoster(S, list(body.emails), { label: body.label, gapDays: gap, test: !!body.test });
          await admin.audit(S.store, who, 'students.add', `${r.added} added${body.label ? ' (' + body.label + ')' : ''}${body.test ? ', test' : ''}`);
          return json(r);
        }
        case 'lookup': return json(await E.lookupEmails(S, list(body.emails)));
        case 'set-test': {
          const r = await E.setTest(S, String(body.id || ''), body.test === true);
          if (r.ok) await admin.audit(S.store, who, 'participant.set_test', `${r.code} marked ${r.test ? 'test' : 'real'}`);
          return reply(r);
        }
        case 'create': {
          const n = Math.max(1, Math.min(300, Number(body.count) || 1));
          const r = await E.createParticipants(S, n, { label: body.label, gapDays: gap, test: !!body.test });
          await admin.audit(S.store, who, 'codes.create', `${n} pilot codes${body.test ? ', test' : ''}`);
          return json(r);
        }
        case 'preview': {   // one throwaway test participant, in the arm chosen, with no wait between sessions
          const conds = type.conditionsOf(c), cond = String(body.condition || '');
          if (cond && !conds.includes(cond)) return json({ error: 'bad_condition', hint: 'That condition no longer exists. Reload the page.' }, 400);
          const r = await E.createParticipants(S, 1, { label: 'preview', gapDays: 0, test: true, condition: cond || undefined });
          const made = r.created[0];
          await admin.audit(S.store, who, 'preview', `${made.code} (${made.condition})`);
          if (made.condition) await S.store.set(`meta/previewed/${made.condition}`, { at: clock(), by: who.name });   // for the launch checklist
          return json({ code: made.code, condition: made.condition, url: `${study.paths.participant}?code=${encodeURIComponent(made.code)}&preview=1` });
        }
        case 'self-test': {
          const r = await runSelfTest(S, { condition: String(body.condition || ''), code: body.code ? String(body.code) : undefined, keep: body.keep === true });
          if (r.done) {
            await admin.audit(S.store, who, 'self_test', `${r.condition}: ${r.passed} passed, ${r.failed} failed${r.kept ? ', kept ' + r.code : ''}`);
            await S.store.set('meta/last-selftest', { at: clock(), condition: r.condition, passed: r.passed, failed: r.failed, by: who.name });   // shown on "My studies"
            // Per condition and per content version, for the launch checklist: a save starts the record over.
            const prev = await S.store.get('meta/selftests'), ver = c.version || 0;
            await S.store.set('meta/selftests', { version: ver, conds: { ...(prev && prev.version === ver ? prev.conds : {}), [r.condition]: { at: clock(), passed: r.passed, failed: r.failed } } });
          }
          return reply(r);
        }
        case 'backup-run': {
          const r = await backup.runBackup(S.store, backupStore(), { budgetMs: 7000 });
          await admin.audit(S.store, who, 'backup.run', `${r.copied} copied, ${r.pending} pending`);
          return json(r);
        }
        case 'delete': {
          const r = await E.deleteParticipant(S, String(body.id || ''));
          if (r.ok) { await backup.purgeParticipant(backupStore(), r.code, r.condition, r.extraKeys); await admin.audit(S.store, who, 'participant.delete', `${r.code}${r.test ? ' (test)' : ''}, ${r.records} records`); }
          return reply(r);
        }
        case 'delete-test': {
          if (body.confirm !== 'DELETE') return json({ error: 'confirm_required' }, 400);
          const r = await E.deleteTestParticipants(S);
          for (const t of r.deleted) await backup.purgeParticipant(backupStore(), t.code, t.condition, t.extraKeys);
          await admin.audit(S.store, who, 'participant.delete_test', `${r.participants} test participants, ${r.records} records`);
          return json({ ok: true, participants: r.participants, records: r.records });
        }
        case 'team-add': return reply(await admin.addMember(S.store, body.name, body.role, who));
        case 'member-set': {   // give, change or remove one researcher account's role on this study (accounts.mjs, setStudyMember)
          const r = await acc.setStudyMember(registry, study.id, { email: body.email, name: body.name, role: body.role }, who, clock());
          if (r.ok) await admin.audit(S.store, who, 'team.account', `${r.member.email}: ${r.member.role || 'removed'}`, clock());
          if (r.ok && r.link && body.send !== false) Object.assign(r, await mailLink(mail, registry, who, 'invite', r.link, { email: r.member.email, name: r.member.name }, clock()));
          return reply(r);
        }
        case 'seal-set': {   // body.publicKey: base64url X25519 key, or null to stop sealing new values; or body.requireBrowser alone
          if (body.publicKey === undefined && typeof body.allowUnsealed === 'boolean') {   // owner's choice to run without a key
            if (body.allowUnsealed === true) {
              if (body.confirm !== 'NO KEY') return json({ error: 'confirm_required', hint: 'Type NO KEY to run this study without an encryption key.' }, 400);
              await S.store.set('meta/unsealed-ok', { reason: 'owner', by: who.name, at: clock() });
              await S.store.delete('meta/key-required');
              await admin.audit(S.store, who, 'seal.unsealed_ok', 'study allowed to take sign-ups without an encryption key', clock());
            } else {
              // The owner's explicit choice: kept as its own marker so a study with earlier sign-ups is not let through again.
              await S.store.set('meta/key-required', { by: who.name, at: clock() });
              await S.store.delete('meta/unsealed-ok');
              await admin.audit(S.store, who, 'seal.unsealed_ok', 'permission to run without an encryption key removed', clock());
            }
            return json({ ok: true, unsealedOk: body.allowUnsealed });
          }
          if (body.publicKey === undefined && typeof body.requireBrowser === 'boolean') {
            const r = await setRequireBrowser(S.store, body.requireBrowser);
            if (r.ok) await admin.audit(S.store, who, 'seal.require_browser', r.requireBrowser ? 'free text and link data accepted only when sealed in the participant\'s browser' : 'the server may seal what a browser could not', clock());
            return reply(r);
          }
          // A study that records voices refuses recordings without a key (types/multimodal.mjs mediaUpload), so turning the key
          // off while recording consent is on stops recording: it needs the owner to confirm, and the log says so.
          let recordingOn = false;
          if (body.publicKey == null) {
            const rec = (await content.getContent(S.store, type)).consent?.recording;
            recordingOn = !!(rec && rec.enabled && (await sealInfo(S.store)).enabled);
            if (recordingOn && body.confirm !== 'REMOVE') return json({ error: 'recording_on', hint: 'This study records voices. Without a key, new recordings are refused. Type REMOVE to turn sealing off anyway.' }, 409);
          }
          // Replacing a study's key with a different one needs the owner to confirm: data sealed from then on needs the new private key.
          const before = await sealInfo(S.store);
          if (body.publicKey != null && before.enabled) {
            const nk = checkPublicKey(String(body.publicKey));
            if (nk && nk.kid !== before.kid && body.confirm !== 'REPLACE') return json({ error: 'replace_key', hint: 'This study already seals with another key. Data sealed from now on needs the new private key. Type REPLACE to continue.' }, 409);
          }
          const r = await setSealKey(S.store, body.publicKey == null ? null : String(body.publicKey), who, clock());
          if (r.ok && (r.enabled ? r.kid !== before.kid : before.enabled)) {
            const what = r.enabled ? (before.enabled ? `sealing key replaced: ${before.kid} to ${r.kid}` : `sealing turned on with key ${r.kid}`) : recordingOn ? 'sealing turned off while recording is on (confirmed); new recordings are refused' : 'sealing turned off';
            await admin.audit(S.store, who, 'seal.set', what, clock());
            await admin.audit(registry, who, 'seal.set', `${study.id}: ${what}`, clock());
          }
          return reply(r);
        }
        case 'team-remove': return reply(await admin.removeMember(S.store, body.id, who));
      }
    }
    return json({ error: 'not_found' }, 404);
  } catch (err) {
    console.error('lab-api error', studyId, route, err);
    await recordError(registry, { study: studyId, route, err }, clock());   // counted by the hourly alert check (alerts.mjs)
    return json({ error: 'server_error' }, 500);
  }
}

const FILE_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
async function serveFile(store, name, req) {
  const f = await store.get(`files/${name}`);
  if (!f || typeof f.data !== 'string') return new Response('not found', { status: 404 });
  const bytes = Buffer.from(f.data, 'base64'), size = bytes.length;
  const head = { 'content-type': f.mime || FILE_TYPES[name.split('.').pop()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=3600', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff' };
  const m = (req.headers.get('range') || '').match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]), end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    return new Response(req.method === 'HEAD' ? null : bytes.subarray(start, end + 1), { status: 206, headers: { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
  }
  return new Response(req.method === 'HEAD' ? null : bytes, { status: 200, headers: { ...head, 'content-length': String(size) } });
}

// Lab-level routes.
//   public:        studies (the listed studies), auth/* (sign in; open an invitation or reset link)
//   any signed-in: me, mystudies, study-summary (a researcher session, or the owner key)
//   researcher:    account/* (their own settings; a session only)
//   owner:         types, studies (all), create, clone, update, delete-study, researchers/*, activity (owner key or a lab owner account)
async function labRoute(route, req, body, { registry, getStore, ownerKey, clock, mail }) {
  const now = clock(), key = req.headers.get('x-admin-key'), bearer = acc.bearerOf(req);
  if (route === 'studies' && req.method === 'GET' && !key && !bearer) {
    return json((await listStudies(registry)).map(s => ({ id: s.id, name: s.name, description: s.description, type: s.type, paths: { participant: s.paths.participant } })));
  }
  if (route.startsWith('auth/')) return authRoute(route.slice(5), req, body, { registry, now, mail });

  // Who is asking: a researcher session, or the owner key.
  let who, session = null;
  if (bearer) {
    session = await acc.sessionAccount(registry, bearer, now);
    if (!session) return json({ error: 'session_expired', hint: 'Your sign-in expired. Sign in again.' }, 401);
    const a = session.account;
    who = { id: 'account', name: a.name, role: a.labOwner ? 'owner' : 'researcher', accountId: a.id, canCreate: a.canCreate === true };
  } else {
    if (!ownerKey) return json({ error: 'admin_disabled', hint: 'Set LAB_ADMIN_KEY (16+ characters) in Netlify environment variables.' }, 503);
    if (await keyAttemptsOver(registry, req, now)) return TOO_MANY();
    who = await admin.authAdmin(registry, key, ownerKey, now);
    if (!who) await noteKeyFailure(registry, req, now);
    if (!who || who.role !== 'owner') return json({ error: 'forbidden' }, 403);
  }
  const isOwner = who.role === 'owner', post = req.method === 'POST';
  const needPost = () => (post ? null : json({ error: 'post_required' }, 405));

  if (route.startsWith('account/')) {
    if (!session) return json({ error: 'account_required', hint: 'These settings belong to a researcher account. Sign in with one.' }, 403);
    return accountRoute(route.slice(8), req, body, { registry, session, now, getStore });
  }
  switch (route) {
    case 'me': return json(session ? { ...acc.me(session.account), role: who.role } : { name: who.name, role: who.role });
    case 'mystudies': return json(await studiesFor(registry, getStore, session ? session.account : null));
    case 'study-summary': {
      const id = new URL(req.url).searchParams.get('id') || '';
      const a = session ? session.account : null;
      if (a && !a.labOwner && !Object.hasOwn(a.studyRoles || {}, id)) return json({ error: 'forbidden' }, 403);
      const study = await getStudy(registry, id);
      if (!study) return json({ error: 'no_study' }, 404);
      return json(await studySummary({ store: blobsStore(getStore, study.storeName), type: typeFor(study), study }));
    }
  }
  if (!isOwner) return researcherRoute(route, req, body, { registry, getStore, session, who, now, post, needPost });
  const studyIds = async () => (await listStudies(registry, { all: true })).map(s => s.id);
  switch (route) {
    case 'studies': return json(await listStudies(registry, { all: true }));
    case 'types': return json(Object.values(TYPES).map(t => ({ id: t.id, label: t.label, description: t.description })));
    case 'templates': return json(templateList());
    case 'create': {   // from a template or a type, or (body.design) from a study design file
      if (!post) return needPost();
      if (body.design) return reply(await importDesign(registry, st => blobsStore(getStore, st.storeName), body.design, { id: body.id, name: body.name, description: body.description }, who, now));
      return reply(await createStudy(registry, body, who));
    }
    case 'clone': {   // a new study with the same design (content, settings, files); no participants or data
      if (!post) return needPost();
      const from = await getStudy(registry, String(body.from || ''));
      if (!from) return json({ error: 'no_study', hint: 'That study no longer exists.' }, 404);
      return reply(await cloneStudy(registry, st => blobsStore(getStore, st.storeName), { store: blobsStore(getStore, from.storeName), type: typeFor(from), study: from }, { id: body.id, name: body.name }, who, now));
    }
    case 'checklist': {   // the same list as a study's admin route, for the console's List button (owners)
      const study = await getStudy(registry, new URL(req.url).searchParams.get('id') || '');
      if (!study) return json({ error: 'no_study' }, 404);
      return json(await checklistFor({ store: blobsStore(getStore, study.storeName), type: typeFor(study), study }));
    }
    case 'update': {
      if (!post) return needPost();
      const id = String(body.id || ''), r = await updateStudy(registry, id, body);
      // Listing or unlisting goes in the study's own activity log; a reason (typed when "List anyway" was chosen) is kept with it.
      if (r.ok && typeof body.listed === 'boolean') {
        const study = await getStudy(registry, id), reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
        if (study) await admin.audit(blobsStore(getStore, study.storeName), who, body.listed ? 'study.list' : 'study.unlist', body.listed ? `listed on the lab page${reason ? ' with required checklist items not done. Reason: ' + reason : ''}` : 'removed from the lab page', now);
      }
      return reply(r);
    }
    case 'delete-study':   // an archived study, for good; the console repeats the call until done (registry.mjs, deleteStudy)
      return needPost() || reply(await deleteStudy({ registry, registryBackup: blobsStore(getStore, 'lab-registry-backup'), getStoreFor: name => blobsStore(getStore, name) }, body.id, body.confirm, who, { now }));
    case 'researchers': return json(await acc.listResearchers(registry));
    case 'researchers/invite': {
      if (!post) return needPost();
      const r = await acc.inviteResearcher(registry, body, who, await studyIds(), now);
      if (r.ok && body.send !== false) Object.assign(r, await mailLink(mail, registry, who, 'invite', r.link, { email: r.account.email, name: r.account.name }, now));
      return reply(r);
    }
    case 'researchers/update': return needPost() || reply(await acc.updateResearcher(registry, String(body.id || ''), body, who, await studyIds(), now));
    case 'researchers/reset-link': {
      if (!post) return needPost();
      const r = await acc.resetLink(registry, String(body.id || ''), who, now);
      if (r.ok && body.send !== false) Object.assign(r, await mailLink(mail, registry, who, r.kind, r.link, { email: r.email, name: r.name }, now));
      return reply(r);
    }
    case 'mail-status': return json({ configured: mail.configured });
    case 'researchers/revoke': return needPost() || reply(await acc.revokeAll(registry, String(body.id || ''), who, now));
    case 'researchers/clear-totp': return needPost() || reply(await acc.clearTotp(registry, String(body.id || ''), who, now));
    case 'researchers/remove': return needPost() || reply(await acc.removeResearcher(registry, String(body.id || ''), who, now));
    case 'activity': return json(await admin.auditLog(registry));
  }
  return json({ error: 'not_found' }, 404);
}

// What a researcher (not a lab owner) may do in the console. A study creator (canCreate) makes studies, from a template, a
// type, a design file, or a copy of a study they own, up to MAX_OWN_STUDIES, and becomes owner of each. An owner of a study
// renames, archives, or restores it; the account that made a study can also delete it for good. Listing a study on the public
// lab page stays with the lab owner.
async function researcherRoute(route, req, body, { registry, getStore, session, who, now, post, needPost }) {
  const a = session && session.account;
  if (!a) return json({ error: 'forbidden' }, 403);
  const owns = id => a.studyRoles && a.studyRoles[id] === 'owner';
  const creator = a.canCreate === true;
  const made = async () => (await listStudies(registry, { all: true })).filter(s => s.createdByAccount === a.id && !s.deletingAt).length;
  const tooMany = async () => ((await made()) >= acc.MAX_OWN_STUDIES ? json({ error: 'limit', hint: `You have made ${acc.MAX_OWN_STUDIES} studies, the most an account can. Delete one you no longer need, or ask the lab owner.` }, 403) : null);
  const andOwn = async r => { if (r.ok) await acc.grantOwner(registry, a.id, r.study.id); return r; };
  switch (route) {
    case 'types': return creator ? json(Object.values(TYPES).map(t => ({ id: t.id, label: t.label, description: t.description }))) : json({ error: 'forbidden' }, 403);
    case 'templates': return creator ? json(templateList()) : json({ error: 'forbidden' }, 403);
    case 'create': {
      if (!creator) return json({ error: 'forbidden', hint: 'Your account cannot create studies. Ask the lab owner.' }, 403);
      if (!post) return needPost();
      const lim = await tooMany(); if (lim) return lim;
      if (body.design) return reply(await andOwn(await importDesign(registry, st => blobsStore(getStore, st.storeName), body.design, { id: body.id, name: body.name, description: body.description }, who, now)));
      return reply(await andOwn(await createStudy(registry, body, who)));
    }
    case 'clone': {
      if (!creator) return json({ error: 'forbidden', hint: 'Your account cannot create studies. Ask the lab owner.' }, 403);
      if (!post) return needPost();
      const from = await getStudy(registry, String(body.from || ''));
      if (!from || !owns(from.id)) return json({ error: 'forbidden', hint: 'You can copy only studies you own.' }, 403);
      const lim = await tooMany(); if (lim) return lim;
      return reply(await andOwn(await cloneStudy(registry, st => blobsStore(getStore, st.storeName), { store: blobsStore(getStore, from.storeName), type: typeFor(from), study: from }, { id: body.id, name: body.name }, who, now)));
    }
    case 'update': {
      if (!post) return needPost();
      const id = String(body.id || '');
      if (!owns(id)) return json({ error: 'forbidden' }, 403);
      if (body.listed !== undefined) return json({ error: 'forbidden', hint: 'Only the lab owner lists a study on the public lab page. Your participant link works without it.' }, 403);
      return reply(await updateStudy(registry, id, { name: body.name, description: body.description, archived: body.archived }));
    }
    case 'delete-study': {   // only a study this account made: an owner role the lab owner gave on their own study does not reach this far
      if (!post) return needPost();
      const s = await registry.get(`studies/${String(body.id || '')}`);
      if (!s || !owns(s.id) || s.createdByAccount !== a.id) return json({ error: 'forbidden', hint: 'You can permanently delete only studies you created. Ask the lab owner.' }, 403);
      return reply(await deleteStudy({ registry, registryBackup: blobsStore(getStore, 'lab-registry-backup'), getStoreFor: name => blobsStore(getStore, name) }, body.id, body.confirm, { ...who, role: 'owner' }, { now }));   // owner of this study (checked above)
    }
  }
  return json({ error: 'forbidden' }, 403);
}

// Emails a link that accounts.mjs just issued, when the lab can send mail, and notes it in the activity log (the address
// and the kind of message, never the link). The response still carries the link, so the console can show it to copy.
async function mailLink(mail, registry, who, kind, link, { email, name }, now) {
  if (!mail || !mail.configured || !link) return { emailed: false };
  const r = await mail.sendLink(kind, link, { email, name, by: who && who.id === 'account' ? who.name : '' });
  await admin.audit(registry, who, r.emailed ? 'mail.sent' : 'mail.failed', `${kind === 'invite' ? 'invitation' : 'password reset'} to ${email}${r.emailError ? ` (${r.emailError})` : ''}`, now);
  return r;
}

// "Forgot your password?": emails a reset link to an active account. The answer is the same whether or not the address has
// an account, and the same whether or not a message went out. Limits: FORGOT_IP_LIMIT requests per address an hour, and one
// message per account every FORGOT_ACCOUNT_MS, so nobody can flood an inbox or keep cancelling someone's newest link.
const FORGOT_IP_LIMIT = 10, FORGOT_WINDOW_MS = 3600000, FORGOT_ACCOUNT_MS = 10 * 60000;
async function sendResetEmail(body, req, { registry, now, mail }) {
  const started = Date.now();
  const r = await resetEmailInner(body, req, { registry, now, mail });
  // Every answer takes at least FORGOT_MIN_MS, so the time to send a message does not tell which addresses have accounts.
  const wait = FORGOT_MIN_MS - (Date.now() - started);
  if (wait > 0) await new Promise(res => setTimeout(res, wait));
  return r;
}
const FORGOT_MIN_MS = 1500;
async function resetEmailInner(body, req, { registry, now, mail }) {
  if (!mail.configured) return json({ error: 'mail_off', hint: 'This lab cannot send email yet. Ask the lab owner for a new link.' }, 503);
  const ip = clientIp(req);
  if ((await failureCount(registry, 'forgot-try/', ip, now, FORGOT_WINDOW_MS)) >= FORGOT_IP_LIMIT) return json({ error: 'too_many_tries', hint: 'Too many requests from this address. Wait an hour and try again.' }, 429);
  await recordFailure(registry, 'forgot-try/', ip, now, FORGOT_WINDOW_MS);
  const email = acc.normalizeEmail(body.email);
  const sent = { ok: true, hint: `If an account uses that address, a link is on its way. It works once and expires in ${acc.RESET_HOURS} hours.` };
  if (!acc.validEmail(email)) return json(sent);
  // the per-account limit is keyed by the account id (a hash of the email), stored hashed again by failureCount
  if ((await failureCount(registry, 'forgot-acct/', acc.accountId(email), now, FORGOT_ACCOUNT_MS)) >= 1) return json(sent);
  await recordFailure(registry, 'forgot-acct/', acc.accountId(email), now, FORGOT_ACCOUNT_MS);
  const r = await acc.selfResetLink(registry, email, now);
  if (r) await mailLink(mail, registry, { name: 'self-service', role: 'researcher' }, 'reset', r.link, { email: r.email, name: r.name }, now);
  return json(sent);
}

// Sign-in and links. No credentials needed; these never say whether an email has an account.
async function authRoute(route, req, body, { registry, now, mail }) {
  if (req.method !== 'POST') return json({ error: 'post_required' }, 405);
  switch (route) {
    case 'forgot': return sendResetEmail(body, req, { registry, now, mail });
    case 'signin': return reply(await acc.signIn(registry, body, { now, ip: req.headers.get('x-nf-client-connection-ip') || '' }));
    case 'link-info': return reply(await acc.linkInfo(registry, body.token, now));
    case 'accept': return reply(await acc.acceptLink(registry, body, now));
  }
  return json({ error: 'not_found' }, 404);
}

// The signed-in researcher's own account.
async function accountRoute(route, req, body, { registry, session, now }) {
  const a = session.account;
  if (route === 'me') {
    const studies = [];
    for (const [id, role] of Object.entries(a.studyRoles || {})) { const st = await getStudy(registry, id); if (st) studies.push({ id, name: st.name, role }); }
    return json({ ...acc.me(a), studies, recoveryRemaining: await acc.recoveryRemaining(registry, a), passwordChangedAt: a.passwordChangedAt || null, expiresAt: session.claims.x });
  }
  if (req.method !== 'POST') return json({ error: 'post_required' }, 405);
  switch (route) {
    case 'name': return reply(await acc.renameSelf(registry, a, body.name));
    case 'password': return reply(await acc.changePassword(registry, a, body, now));
    case 'totp-setup': return reply(await acc.totpSetup(registry, a));
    case 'totp-enable': return reply(await acc.totpEnable(registry, a, body.code, now));
    case 'totp-disable': return reply(await acc.totpDisable(registry, a, body.password, now));
    case 'recovery': return reply(await acc.regenRecovery(registry, a, body.password, now));
    case 'signout':
      await acc.revokeSession(registry, session.claims, now);
      await admin.audit(registry, { name: a.name, role: 'researcher' }, 'signout', a.email, now);
      return json({ ok: true });
    case 'signout-all': {
      const r = await acc.bumpEpoch(registry, a.id);
      if (r.error) return reply(r);
      await admin.audit(registry, { name: a.name, role: 'researcher' }, 'signout.all', a.email, now);
      return json({ ok: true });
    }
  }
  return json({ error: 'not_found' }, 404);
}

// "My studies": the studies this caller can open (all of them for an owner), with what is cheap to read: one get for the
// last backup and one for the last self-test per study. Participant counts are not here (see studySummary).
async function studiesFor(registry, getStore, account) {
  const all = await listStudies(registry, { all: true });
  const rows = account && !account.labOwner ? all.filter(s => Object.hasOwn(account.studyRoles || {}, s.id) && (!s.archived || account.studyRoles[s.id] === 'owner')) : all;
  return Promise.all(rows.map(async s => {
    const bk = await backup.backupStatus(blobsStore(getStore, s.backupName)), st = await blobsStore(getStore, s.storeName).get('meta/last-selftest');
    return { id: s.id, name: s.name, type: s.type, typeLabel: (TYPES[s.type] || {}).label || s.type, role: account && !account.labOwner ? account.studyRoles[s.id] : 'owner', paths: s.paths, listed: !!s.listed, archived: !!s.archived, builtIn: !!s.builtIn,
      deleting: !!s.deletingAt, lastBackupAt: bk.lastCompleteAt || null, lastBackupTriedAt: bk.lastRunAt || null, lastSelfTest: st || null };
  }));
}

// Participant counts for one study, read when asked for: it lists the study's participants, which is too much work for every page load.
async function studySummary(S) {
  const rows = await E.listParticipants(S), agg = () => ({ started: 0, completed: 0, total: 0 });
  const real = agg(), test = agg(); let last = null;
  for (const p of rows) {
    const g = p.test ? test : real;
    g.total++;
    if (p.consented || p.completedSessions > 0 || p.inProgress > 0) g.started++;
    if (p.totalSessions > 0 && p.completedSessions >= p.totalSessions) g.completed++;
    if (p.lastSeenAt && (!last || p.lastSeenAt > last)) last = p.lastSeenAt;
  }
  return { real, test, lastActivityAt: last };
}
