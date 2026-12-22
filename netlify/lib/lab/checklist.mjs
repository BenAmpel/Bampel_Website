// CCAIR Behavioral Lab: the "Ready to launch" checklist for one study.
//   launchChecklist(S, content, facts) -> [{ id, ok, level: 'required'|'recommended', label, detail, fix: { tab, sub?, focus? } }]
// Pure: it reads the saved content and a few facts the router gathers from the study's store (checklistFacts), and
// never touches the store itself. `fix` says where the admin page sends the researcher: a top-level tab (content,
// privacy, participants), a section of Edit study (sub), and a control to focus. Wording is for researchers, not developers.
// facts: { sealed, unsealedOk, keyRequired, conditions: [id], previewed: { [condition]: at }, selfTest: { version, conds: { [condition]: { at, passed, failed } } } | null }

import { CATALOG, enabledMeasures } from './measures.mjs';

// A bracket that marks text to be replaced: [PHONE], [DATA FREEZE DATE], [Insert name]. Not a link ([text](url)).
const PLACEHOLDER_RE = /\[(?:\$?[A-Z][A-Z0-9 _/&.'-]{1,60}|(?:insert|replace|todo|tbd|fill in|your)[^\]\n]{0,80})\](?!\()/g;
// A marker the lab's own templates put where the IRB-approved consent text goes: [Draft. ...], [DRAFT placeholder: ...], [Paste ...].
const DRAFT_MARK_RE = /\[\s*(?:draft|paste)\b[^\]]*\]/i;

const isText = v => typeof v === 'string' && v.trim() !== '';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Text participants read, with the place a researcher fixes it: [text, fix].
function participantText(c) {
  const out = [], consent = c.consent || {};
  for (const p of Array.isArray(consent.paragraphs) ? consent.paragraphs : []) out.push([p, { tab: 'content', sub: 'consent' }]);
  out.push([consent.agreeLabel, { tab: 'content', sub: 'consent' }]);
  if (consent.recording) out.push([consent.recording.label, { tab: 'content', sub: 'consent' }]);
  for (const k of Object.keys(c.measures?.consent || {})) out.push([c.measures.consent[k], { tab: 'content', sub: 'measures' }]);
  for (const v of Object.values(c.text || {})) out.push([v, { tab: 'content', sub: 'text' }]);
  for (const kind of ['pre', 'post']) for (const q of (c.survey && c.survey[kind]) || []) out.push([q && q.text, { tab: 'content', sub: kind }]);
  if (c.chat) { out.push([c.chat.scenario, { tab: 'content', sub: 'chat' }]); out.push([c.chat.opening, { tab: 'content', sub: 'chat' }]); }
  return out.filter(([t]) => typeof t === 'string');
}

// Items a study type marks `placeholder: true` (stimuli or call scripts still to be replaced), anywhere in the content.
function markedPlaceholders(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return 0;
  let n = node.placeholder === true ? 1 : 0;
  for (const [k, v] of Array.isArray(node) ? node.entries() : Object.entries(node)) if (!String(k).startsWith('_')) n += markedPlaceholders(v, depth + 1);
  return n;
}

export function launchChecklist(S, c, facts = {}) {
  const items = [], consent = c.consent || {}, en = c.enrollment || {}, pn = en.panel || {};
  const add = (id, ok, level, label, detail, fix) => items.push({ id, ok: !!ok, level, label, detail, fix });
  const conditions = Array.isArray(facts.conditions) ? facts.conditions : [];
  const typeId = S && S.type && S.type.id;

  // Consent text: there, and not the template's stand-in.
  const paras = Array.isArray(consent.paragraphs) ? consent.paragraphs.filter(isText) : [];
  const standIn = paras.some(p => DRAFT_MARK_RE.test(p));
  add('consent_text', paras.length > 0 && !standIn, 'required', 'Consent text written',
    !paras.length ? 'There is no consent text yet. Paste the text your IRB approved.'
      : standIn ? 'The consent still has the template\'s stand-in line in square brackets. Replace it with the text your IRB approved.'
        : `The consent has ${plural(paras.length, 'paragraph', 'paragraphs')}.`,
    { tab: 'content', sub: 'consent' });

  // IRB approval: the existing "approved" box (it also removes the draft banner participants see).
  const protocol = isText(consent.irbProtocol) ? consent.irbProtocol.trim() : '';
  add('irb_approved', consent.approved === true, 'required', 'IRB approval confirmed',
    consent.approved === true ? `You confirmed that the IRB approved this consent text${protocol ? ` (protocol ${protocol})` : ''}.`
      : 'Tick the IRB-approved box once your IRB has approved this consent text. Until then, participants see a banner that says it is a draft.',
    { tab: 'content', sub: 'consent', focus: 'irb' });

  // Optional behavior measures: the consent text changes with them, so the approval above has to cover them.
  const on = CATALOG.filter(m => enabledMeasures(c, S.type.id).includes(m.key));
  if (on.length) add('behavior_measures', false, 'recommended', 'Behavior measures covered by the IRB approval',
    `This study has ${plural(on.length, 'behavior measure', 'behavior measures')} turned on (${on.map(m => m.label.toLowerCase()).join(', ')}), and the consent page shows a line for each. Check that your approved protocol and consent text cover them. This reminder stays while any is on.`,
    { tab: 'content', sub: 'measures' });

  // Study key, or the owner's choice to run without one.
  const noKey = facts.unsealedOk === true && facts.keyRequired !== true;
  add('study_key', facts.sealed === true || noKey, 'required', 'Study key set up, or the no-key choice made',
    facts.sealed === true ? 'Emails and typed answers are encrypted with this study\'s key.'
      : noKey ? 'The owner chose to run this study without a key, so emails and typed answers are stored readable.'
        : 'Without a key, emails and typed answers are stored readable. Make a key, or have the owner choose to run without one, on the Encryption tab.',
    { tab: 'privacy' });

  // AI instructions read and edited by a person (chatbot studies).
  if (typeId === 'chatbot' || (c.chat && typeof c.chat.promptsReviewed === 'boolean')) {
    const ok = !!(c.chat && c.chat.promptsReviewed === true);
    add('prompts_reviewed', ok, 'required', 'AI instructions reviewed',
      ok ? 'Someone has read and edited the instructions the chatbot is given.'
        : 'The chatbot\'s instructions are still drafts. Read each one against your study, edit it, then tick the box that says you reviewed them.',
      { tab: 'content', sub: 'design', focus: 'prompts' });
  }

  // Text still waiting to be filled in.
  const found = [];
  let where = null;
  for (const [text, fix] of participantText(c)) {
    for (const m of text.replace(new RegExp(DRAFT_MARK_RE.source, 'gi'), '').matchAll(PLACEHOLDER_RE)) { found.push(m[0]); where = where || fix; }
  }
  const marked = markedPlaceholders(c);
  const unique = [...new Set(found)];
  const parts = [];
  if (found.length) parts.push(`${plural(found.length, 'bracketed gap', 'bracketed gaps')} in text participants read (${unique.slice(0, 3).join(', ')}${unique.length > 3 ? ' and more' : ''})`);
  if (marked) parts.push(`${plural(marked, 'item is', 'items are')} marked as stand-ins`);
  add('placeholders', !found.length && !marked, 'required', 'No unfilled placeholders',
    parts.length ? `Still to replace: ${parts.join(', and ')}.` : 'No bracketed gaps or stand-in items were found.',
    where || { tab: 'content' });

  // Online panel codes.
  if (pn.enabled === true) {
    const doneOk = !!(pn.completionCode || pn.redirectUrl || pn.completionUrl), outOk = !!(pn.screenOutCode || pn.screenOutUrl);
    const missing = [!doneOk && 'completion code', !outOk && 'screened-out code'].filter(Boolean);
    add('panel_codes', doneOk && outOk, 'required', 'Panel completion and screened-out codes set',
      missing.length ? `Online panel is on, but there is no ${missing.join(' and no ')} yet. Participants who finish or are screened out would have nothing to enter.`
        : 'Participants get a code or a link back to the panel when they finish or are screened out.',
      { tab: 'content', sub: 'consent', focus: 'panel' });
    // Studies with the stop link on every step send people back to the panel part-way; without this code they get no button.
    if (c.design?.stopAnywhere) add('panel_return_code', !!pn.returnCode, 'recommended', 'Panel returned code set',
      pn.returnCode ? 'Participants who stop early get a code or a link back to the panel.'
        : 'There is no returned code yet. Participants who stop early would have no button back to the panel.',
      { tab: 'content', sub: 'consent', focus: 'panel' });
  }

  // Every condition tried once as a participant.
  if (conditions.length) {
    const seen = facts.previewed || {}, left = conditions.filter(x => !seen[x]);
    add('previewed', !left.length, 'recommended', 'Every condition previewed',
      left.length ? `Not previewed yet: ${left.slice(0, 6).join(', ')}${left.length > 6 ? ' and more' : ''}. Choose each in the preview bar and walk through it.`
        : `You have previewed all ${plural(conditions.length, 'condition', 'conditions')}.`,
      { tab: 'content', focus: 'preview' });

    // Self-test on the version saved now.
    const st = facts.selfTest, same = !!st && st.version === (c.version || 0), conds = same ? st.conds || {} : {};
    const pending = conditions.filter(x => !(conds[x] && conds[x].passed > 0 && !conds[x].failed));
    add('self_test', !pending.length, 'recommended', 'Self-test passed on this version',
      !pending.length ? 'The self-test passed for every condition on the saved version.'
        : st && !same ? 'The study was saved after the last self-test. Run it again (study owners can).'
          : `The self-test has not passed yet for ${pending.slice(0, 6).join(', ')}${pending.length > 6 ? ' and more' : ''}. Study owners can run it under Testing tools.`,
      { tab: 'participants', focus: 'selftest' });
  }

  // Target sample size.
  const q = en.quota || {};
  const capped = (Number.isInteger(q.total) && q.total > 0) || Object.values(q.perCondition || {}).some(v => Number.isInteger(v) && v > 0);
  add('sample_size', capped, 'recommended', 'Target sample size set',
    capped ? (Number.isInteger(q.total) && q.total > 0 ? `Sign-ups stop at ${q.total} people.` : 'Sign-ups stop at the limits you set for each condition.')
      : 'No limit on sign-ups is set. Enter how many people you need in the Quotas boxes so the study closes when it is full.',
    { tab: 'content', sub: 'consent', focus: 'quota' });

  // Minutes per session (always filled in; this catches a value that is not a usable number).
  const mins = c.minutesPerSession;
  add('minutes', Number.isInteger(mins) && mins > 0, 'recommended', 'Minutes per session set',
    Number.isInteger(mins) && mins > 0 ? `Participants are told a session takes about ${mins} minutes. Check that this matches your pilot.` : 'Enter how long one session takes, so participants know what to expect.',
    { tab: 'content', sub: 'consent', focus: 'minutes' });

  return items;
}

// ready: every required item is done.
export const isReady = items => items.every(i => i.level !== 'required' || i.ok);
