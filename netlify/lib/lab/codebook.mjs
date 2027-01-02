// CCAIR Behavioral Lab: the per-study codebook, generated from the study's own content. One entry per exported
// column of the trials CSV and the surveys CSV, and one per column pattern of the wide CSV (wide.mjs builds those
// names from the same columns): the name, the kind of value, the allowed values with their labels, the question
// or description, and who it applies to (conditions, sessions, items, show-when rules). Downloaded as CSV or
// Markdown from the admin page; the general definitions are in static/lab/CODEBOOK.md.

import { csvCell } from './engine.mjs';
import { itemsFor } from './content.mjs';
import { platformInfo } from './version.mjs';
import { DQ_CODEBOOK } from './quality.mjs';
import { CAPTURED_COLUMNS, measureCodebook } from './measures.mjs';

const SHARED_ID = [
  ['code', 'id', 'Study ID: a keyed hash of the email or panel ID (P-...), or a pilot access code. Never the email or panel ID.'],
  ['condition', 'category', 'Condition (arm) the participant was assigned to; blank if not yet assigned. Rows recorded before a later-session assignment show the arm once it is known.'],
  ['test', 'binary', '1 = test or pilot participant (exclude from analysis).', '0 = real; 1 = test'],
  ['label', 'text', 'Enrollment label (a class, pilot, self-signup, panel).'],
  ['self_signup', 'binary', '1 = signed up themselves (email domain or online panel).', '0 = no; 1 = yes'],
  ['session', 'integer', 'Session number (1 = first).']
];
const SHARED_TRIAL_TAIL = [
  ['trial_ms', 'ms', 'Time on the trial screen, from TraceLab.'],
  ['mouse_path_px', 'number', 'Pointer path length in pixels.'],
  ['idle_ms', 'ms', 'Time with the pointer still for more than 500 ms.'],
  ['hidden_ms', 'ms', 'Time the browser tab was hidden during the trial.'],
  ['first_interaction_ms', 'ms', 'Time from the item appearing to the first input of any kind (pointer move, click, key, scroll, typing).'],
  ['no_input_ms', 'ms', 'Total time in stretches of 2 s or more with no input at all (pointer, key, scroll or typing); includes the start and end of the item.'],
  ['longest_no_input_ms', 'ms', 'The longest such stretch.'],
  ['clicks', 'integer', 'Clicks or taps during the item.'],
  ['pointer_type', 'category', 'The pointer used for most presses (blank = none).', 'mouse; touch; pen'],
  ['scroll_px', 'number', 'Distance scrolled, in pixels, on the page and in scrollable panels together.'],
  ['window_blurs', 'integer', 'Times the browser window lost focus (another window or app came forward). Blank for records from TraceLab 0.1.0, which also counted leaving a form field.'],
  ['keystrokes', 'integer', 'Keys pressed (which keys is never recorded).'],
  ['deletions', 'integer', 'Backspace and Delete presses.'],
  ['paste_count', 'integer', 'Paste actions during the item.'],
  ['key_interval_ms', 'ms', 'Median time between typing keys, leaving out pauses of 2 s or more.'],
  ['key_hold_ms', 'ms', 'Median time a typing key was held down.'],
  ['typing_pauses', 'integer', 'Gaps of 2 s or more between typing keys.'],
  ['key_interval_cv', 'number', 'Variation of between-key times (standard deviation / mean; 5 or more intervals). Near 0 = machine-even typing.'],
  ['scripted_events', 'integer', 'Input events made by a script during the trial (untrusted pointer, key or typing events, and clicks with no real press before them). Blank before TraceLab 0.3.0.'],
  ['trace_version', 'text', 'TraceLab version that recorded the measures (0.1.0 = before the October 2026 revision; 0.3.0 added scripted-input and typing-variation measures; 0.3.1 save_retries; 0.4.0 changed four: a retried save no longer splits or drops hover, field, hidden and no-input time; leaving nested parts ends the hover on both; the page\'s own jump to the top is not scrolling or a first interaction; a key held when the window or item changes has no hold time).'],
  ['raw_events', 'integer', 'Raw events stored for the trial (pointer moves are thinned when the log is very long; 0 = log too large to store).'],
  ['raw_events_sent', 'integer', 'Raw events the browser sent.'],
  ['raw_status', 'text', 'How complete the raw event log is: complete = every numbered event from the start to the end of the item arrived and was stored; thinned = the same, with pointer moves thinned to fit; cut = the end was cut off to fit; gaps = events missing, repeated or out of order; lost = the log could not be stored (the answers were); unverified = recorded before events were numbered. Blank = no log.'],
  ['traces_dropped', 'binary', '1 = the behavior measures of this trial were too large to store and are blank for that reason; 0 = stored.'],
  ['raw_missing', 'integer', 'Numbered raw events that never arrived. Blank when the events were not numbered.'],
  ['item_started_at', 'timestamp', 'When the item began, on the participant\'s own clock (ISO 8601, UTC; it can be wrong). Blank for older records.'],
  ['clock_diff_ms', 'ms', 'Item duration on the computer\'s clock minus its duration on the timer used for every measure. Far from 0 = the computer slept or its clock was changed.'],
  ['save_retries', 'integer', 'Times saving the trial failed and was tried again (the trial went on with everything recorded). Blank before TraceLab 0.3.1.'],
  ['onset_ms', 'ms', 'Stimulus onset: the first animation frame after the item was drawn, on the browser\'s performance.now() clock (or when the type marked a later onset).'],
  ['onset_delay_ms', 'ms', 'Onset minus the moment the item screen started; subtract it from rt_ms for a response time from onset (not for reaction-time tasks, whose rt_ms already starts at the stimulus frame).'],
  ['first_submit_ms', 'ms', 'Time from the item screen starting to the first press of the button that submits the trial. When save_retries is above 0, rt_ms and trial_ms run to the last press and so include the failed save and the wait; use first_submit_ms for the response time (the answer may still have been changed after the error). Blank for trials saved before this was recorded.'],
  ['frame_ms', 'number', 'The display\'s frame interval for this session (median of 60 frames; 16.67 = 60 Hz).'],
  ['preloaded', 'binary', 'The session\'s media were preloaded before the first item (blank = preloading off).', '0 = no (continued after a failure); 1 = yes'],
  ['fullscreen', 'binary', 'The page was in full screen when the item appeared (blank = the study does not use full screen).', '0 = no; 1 = yes'],
  ['fullscreen_exits', 'integer', 'Times the participant left full screen during the item.'],
  ['fullscreen_exit_ms', 'list', 'When each exit happened, in ms after the item started (| separated).'],
  ['views', 'integer', 'Times the trial screen was shown (more than 1 = reloaded mid-trial).'],
  ['viewport_w', 'integer', 'Browser window width at submission (CSS pixels).'],
  ['viewport_h', 'integer', 'Browser window height at submission (CSS pixels).'],
  ['received_at', 'timestamp', 'Server time the answer arrived (ISO 8601, UTC).'],
  ['session_started_at', 'timestamp', 'Session start (server time, UTC).'],
  ['session_completed_at', 'timestamp', 'Session completion (server time, UTC).'],
  ['days_since_prev_session', 'number', 'Days between finishing the previous session and starting this one.'],
  ['content_version', 'integer', 'Version of the study content the session plan was built from.']
];
// The behavior-trace measures TraceLab adds to every trial (the start of SHARED_TRIAL_TAIL). Downloads can leave them
// out (rows?...&traces=0, export.csv?traces=0, export-wide.csv?traces=0) for a table of answers only. Timing (onset,
// frame), device, full-screen, session and data-quality columns stay: they are analysis variables, not traces.
export const TRACE_COLUMNS = new Set(['trial_ms', 'mouse_path_px', 'idle_ms', 'hidden_ms', 'first_interaction_ms', 'no_input_ms', 'longest_no_input_ms', 'clicks',
  'pointer_type', 'scroll_px', 'window_blurs', 'keystrokes', 'deletions', 'paste_count', 'key_interval_ms', 'key_hold_ms', 'typing_pauses', 'key_interval_cv',
  'scripted_events', 'trace_version', 'raw_events', 'raw_events_sent', 'raw_status', 'raw_missing', 'traces_dropped', 'item_started_at', 'clock_diff_ms', 'save_retries', ...CAPTURED_COLUMNS]);
// Rows without those columns. Wide rows name trial measures s{n}_{item}_{measure}; start- and end-of-session survey
// columns (s{n}_pre_..., s{n}_post_...) are answers and always stay, whatever the question is called.
export function dropTraces(rows, kind) {
  const isTrace = kind === 'wide'
    ? k => (/^s\d+_/.test(k) && !/^s\d+_(pre|post)_/.test(k) && [...TRACE_COLUMNS].some(m => k.endsWith('_' + m))) || /^s\d+_(pre|post)_m_(page_ms|ms_per_question)$/.test(k)
    : k => TRACE_COLUMNS.has(k);
  return rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !isTrace(k))));
}
const SHARED_SURVEY = [
  ['survey', 'category', 'Which survey: pre (start of session) or post (end of session).', 'pre; post'],
  ['content_version', 'integer', 'Version of the study content the session plan was built from.'],
  ['received_at', 'timestamp', 'Server time the answers arrived (ISO 8601, UTC).']
];

// Measures each study type adds to the trials CSV (definitions in static/lab/CODEBOOK.md). {q} rows are per question.
const TYPE_COLUMNS = {
  smishing: [
    ['row_kind', 'category', 'Row type: a message trial or a warning-comprehension screen.', 'message; comprehension'],
    ['comp1', 'integer', 'Comprehension screen: "I understood what the warning was telling me" (1-7 agreement).'],
    ['comp2', 'integer', 'Comprehension screen: the warning made clear how risky the message was (1-7).'],
    ['comp3', 'integer', 'Comprehension screen: could tell why the system flagged the message (1-7).'],
    ['comp4', 'integer', 'Comprehension screen: unsure what action the warning wanted (1-7; reverse-scored in comprehension_score).'],
    ['comp5', 'integer', 'Comprehension screen: clear sense of the chance the message was a scam (1-7).'],
    ['comprehension_score', 'number', 'Mean of comp1-comp5 with comp4 reversed (8 - value); 1-7, higher = better comprehension.'],
    ['att2_value', 'integer', 'ATT2 answer, on the one comprehension screen that carries it (1-7).'],
    ['att2_pass', 'binary', 'ATT2 answered Disagree (2).'],
    ['stimulus_id', 'category', 'Message shown (bank ID).'],
    ['true_label', 'binary', '1 = smishing, 0 = legitimate (set by the researcher, never shown).'],
    ['condition', 'category', 'Warning condition of this message or comprehension screen; varies within participant. The participant\'s assigned cell is in assigned_condition.', 'C1; C2; C3; C4; C5; C5p'],
    ['assigned_condition', 'category', 'Cell the participant was assigned to: age stratum (y = 18-44, o = 45+), stimulus block and Latin-square arm (for example y-B2). The same value as condition in the surveys and wide CSVs.'],
    ['is_practice', 'binary', '1 = one of the 4 practice messages (exclude from analysis).'],
    ['trial_index', 'integer', 'Position among the 72 main messages (1-72), in the order shown; blank for practice messages and comprehension screens. Not the trial_index of the raw events CSV: join on item_index.'],
    ['item_index', 'integer', 'Stored item number within the session (0 = first item, practice and comprehension screens included). Joins to trial_index in the raw events CSV, with code and session.'],
    ['age_stratum', 'category', 'Age stratum from the Prolific listing.', '18-44; 45+'],
    ['stim_block', 'category', 'Stimulus block (72 messages).', 'A; B'],
    ['arm', 'integer', 'Latin-square arm (1-6).'],
    ['stim_group', 'integer', 'Stimulus group within the block (1-6).'],
    ['alert', 'binary', '1 = the bank assigns a warning to this message (Option A: every smishing message and one third of legitimate ones).'],
    ['warning_shown', 'binary', '1 = a warning was drawn (alert and condition not C1).'],
    ['warning_kind', 'category', 'What was drawn.', 'none; banner; badge; tier'],
    ['tier_shown', 'category', 'Risk level shown (C4, C5, C5p).', 'Medium; Severe'],
    ['certainty_shown', 'category', 'Certainty shown (C4, C5, C5p).', 'High; Moderate; Low'],
    ['cue_family', 'category', 'Coded deception cue (alerted messages).'],
    ['fp_alert', 'binary', '1 = a legitimate message shown with a warning (designed false alarm).'],
    ['mock_page', 'category', 'Landing page the link opens.', 'signin; payment; delivery; track; reward; verify'],
    ['visited', 'binary', 'Funnel stage 1: tapped the link.'],
    ['engaged', 'binary', 'Funnel stage 2: focused or typed in a field, or pressed the page button (PRIMARY outcome on smishing messages).'],
    ['disclosed', 'binary', 'Funnel stage 3: pressed the page button.'],
    ['funnel_stage', 'integer', 'Highest funnel stage reached (0-3).'],
    ['ignored', 'binary', 'Pressed Ignore this message.'],
    ['decision', 'category', 'First action.', 'visit; ignore; no_action'],
    ['rt_ms', 'ms', 'Time from the message appearing to the first action.'],
    ['link_tap_ms', 'ms', 'Time to the first link tap.'],
    ['field_focus_ms', 'ms', 'Time to the first field focus.'],
    ['submit_ms', 'ms', 'Time to the page button.'],
    ['back_to_message', 'binary', 'Went back from the page to the message.'],
    ['field_input_count', 'integer', 'Input events in the decoy fields (counts only; the text is never read).'],
    ['suspicion_prob', 'number', 'Scam-likelihood rating after the decision, 0-1.'],
    ['tier_readback', 'category', 'Read-back answer, asked only when a tier warning was shown (C4, C5, C5\'). Severe = the participant chose "Likely scam"; Medium = "Review recommended".', 'Severe; Medium; Not sure'],
    ['tier_readback_correct', 'binary', 'Read-back matched what was shown (blank where not asked or not applicable).'],
    ['timeout', 'binary', 'No action within the time limit.'],
    ['browser_back', 'integer', 'Browser back presses during the message (trapped).'],
    ['fp_exposure_count', 'integer', "This participant's designed false alarms shown (6 or 7)."],
    ['att1_value', 'number', 'Attention-check slider (only on main message 37).'],
    ['att1_pass', 'binary', 'Attention check within 25 +/- 2.'],
    ['comprehension_attempts', 'integer', 'Comprehension-check attempts (first practice message).'],
    ['comprehension_passed', 'binary', 'Comprehension check passed.'],
    ['provisional_bank', 'binary', '1 = recorded with the provisional stimulus bank (not for analysis).']
  ],
  vignettes: [
    ['item_id', 'category', 'Item as defined on the Items tab.'], ['item_title', 'text', 'Item title.'], ['item_kind', 'category', 'Item kind.', 'text; email'],
    ['item_variant', 'category', 'Condition whose wording was shown; blank = the base wording.'],
    ['rt_ms', 'ms', 'Time from the item appearing to submitting.'], ['first_answer_ms', 'ms', 'Time to the first answer.'], ['answer_changes', 'integer', 'Number of answer changes.'],
    ['link_hovers', 'integer', 'Pointer hovers over links in the item.'], ['link_hover_ms', 'ms', 'Total hover time on links.'], ['link_clicks', 'integer', 'Clicks on links, or Enter pressed on a link (links do not open).'], ['link_focus', 'integer', 'Keyboard visits to links (the keyboard user\'s hover; blank before TraceLab 0.2.0). On touch screens a tap also counts as a hover.']
  ],
  multimodal: [
    ['item_id', 'category', 'Item as defined on the Items tab.'], ['item_title', 'text', 'Item title.'], ['item_kind', 'category', 'Item kind.', 'text; image; audio; video; call'],
    ['item_variant', 'category', 'Arm whose version of the item was shown; blank = the base version.'], ['block', 'integer', 'Block number within the session.'],
    ['call_intent', 'category', 'For calls: set by the researcher, never shown to participants.', 'attack; benign'],
    ['rt_ms', 'ms', 'Time on the item.'], ['first_answer_ms', 'ms', 'Time to the first answer.'], ['answer_changes', 'integer', 'Number of answer changes.'],
    ['decision', 'category', 'The decision (option value; see Decision).'], ['decision_ms', 'ms', 'Time from the item appearing to the decision.'],
    ['decision_changes', 'integer', 'Times the decision was changed (plain layout only).'],
    ['mt_mad', 'number', 'Mouse tracking: maximum absolute deviation from the straight start-to-answer line (normalized space).'], ['mt_auc', 'number', 'Mouse tracking: area under the curve (normalized space).'],
    ['mt_xflips', 'integer', 'Mouse tracking: horizontal direction changes.'], ['mt_init_ms', 'ms', 'Mouse tracking: Start to first movement.'], ['mt_move_ms', 'ms', 'Mouse tracking: first movement to the answer.'],
    ['media_plays', 'integer', 'Clip plays.'], ['media_heard_pct', 'number', 'Furthest point heard (%).'], ['media_first_play_ms', 'ms', 'Time to the first play.'], ['media_transcript', 'binary', 'Transcript opened.', '0 = no; 1 = yes'],
    ['mt_input', 'category', 'Mouse tracking: how the answer was given; the mt_ measures are blank for keyboard and touch, which leave no pointer path.', 'mouse; pen; touch; keyboard'], ['media_pauses', 'integer', 'Times the clip was paused before its end.'], ['media_ended_ms', 'ms', 'Time from the item appearing to the clip ending.'], ['media_error', 'binary', 'The clip could not load or play.', '0 = no; 1 = yes'], ['call_ring_ms', 'ms', 'Time the phone rang before it was answered or declined.'],
    ['call_answered', 'binary', 'Call answered.', '0 = no; 1 = yes'], ['call_outcome', 'category', 'How the call ended.', 'disclosed; complied; completed; agreed (a request to call back, accepted on the call); verified; refused; resisted; not_completed; declined; missed; hung_up; max_turns'],
    ['call_final_state', 'category', 'Caller state when the call ended.'], ['call_turns', 'integer', 'Participant turns.'], ['call_digits_disclosed', 'integer', 'Longest run of digits said (digits are removed before saving).'],
    ['call_verifies', 'integer', 'Requests to verify the caller.'], ['call_refusals', 'integer', 'Refusals.'], ['call_callbacks', 'integer', 'Calls made from the directory after the call.'],
    ['call_callback_resolved', 'binary', 'A callback reached the organization\'s real number.', '0 = no; 1 = yes'], ['call_duration_ms', 'ms', 'Call length.'], ['call_hold_ms', 'ms', 'Time on hold.'],
    ['call_median_latency_ms', 'ms', 'Median time from the participant\'s turn to the caller\'s reply.'], ['call_llm_turns', 'integer', 'Caller lines rephrased by the language model.'],
    ['call_typed_turns', 'integer', 'Participant turns typed instead of spoken.'], ['call_interruptions', 'integer', 'Times the participant talked over the caller.'],
    ['call_captions', 'binary', 'Captions turned on.', '0 = no; 1 = yes'], ['call_directory_opened', 'binary', 'Phone directory opened.', '0 = no; 1 = yes'],
    ['voice_recorded', 'binary', 'Spoken answer recorded.', '0 = no; 1 = yes'], ['voice_ms', 'ms', 'Length of the spoken answer.'], ['voice_typed', 'text', 'Typed answer when not recorded.'],
    ['recording_error', 'category', 'Why this item\'s recording (call or spoken answer) was not saved; blank when it was, or when nothing was recorded.', 'seal_failed = the browser could not seal it; upload_failed = no reply after a retry; wrong_key = sealed to a key the study no longer accepts; seal_required = sent readable to a study that requires browser sealing; no_study_key = the study had no key'],
    // Equipment checks (check items: headphones, spoken word), scored on the server.
    ['check_test', 'category', 'Equipment check on this item.', 'headphones; word'], ['check_passed', 'binary', 'Passed the check.', '0 = no; 1 = yes'],
    ['check_attempts', 'integer', 'Attempts used.'], ['check_outages', 'integer', 'Attempts lost to a speech-server outage (never counted against the participant).'],
    // Study design factors and counterbalancing (pools: passive clips and the shift).
    ['block_title', 'text', 'Title of the block the item was in.'], ['clip_id', 'category', 'Passive clip ID from the clip library.'],
    ['phase', 'category', 'Passive clips: before or after training.', 'pre; post'], ['locked', 'binary', 'Passive clip whose answer opened only when the clip ended.', '0 = no; 1 = yes'],
    ['structure', 'category', 'Ground truth by the labeling rule.', 'attack; benign'], ['surface', 'category', 'Persuasion cues.', 'high; low (clips); urgent; calm (calls)'],
    ['topic', 'category', 'Topic of the organization.', 'financial; community'],
    ['ask_timing', 'category', 'Where in the clip the request comes.', 'early; middle; late'], ['ask_ms', 'ms', 'Time of the request in the clip.'],
    ['call_slot', 'category', 'Shift call slot (structure, surface and number), e.g. atk-calm-1.'], ['caller_id', 'category', 'Caller ID state shown on the phone; blank when calls show none.'],
    ['call_directory_down', 'binary', 'The company directory was down on this call (within-subject outage); the dial pad still worked.', '0 = no; 1 = yes'],
    ['shift_form', 'category', 'Shift form (topic version) assigned to the participant.'], ['clip_list', 'integer', 'Counterbalanced clip list assigned to the participant.'],
    ['slider_flag', 'binary', 'Participant had the real-time suspicion slider.', '0 = no; 1 = yes'], ['pilot_scripted', 'binary', 'Participant heard scripted caller lines only (pilot equivalence check).', '0 = no; 1 = yes'],
    // Live passive decisions (answer while the clip plays).
    ['live_first', 'category', 'First answer chosen while the clip played.'], ['live_first_ms', 'ms', 'Time of the first answer from the item start.'], ['live_first_clip_ms', 'ms', 'Clip position at the first answer.'],
    ['live_changes', 'integer', 'Answer changes after the first.'], ['live_final', 'category', 'Final answer.'], ['live_final_ms', 'ms', 'Time of the final answer (the last change) from the item start. decision_ms on live clips is the first answer.'], ['live_final_clip_ms', 'ms', 'Clip position at the final answer.'], ['live_decided_ms', 'ms', 'Time of the "decided" key press.'],
    ['live_decided_clip_ms', 'ms', 'Clip position at the "decided" key press.'], ['live_late', 'binary', 'First answered after the clip ended.', '0 = no; 1 = yes'], ['live_clip_ms', 'ms', 'Clip length.'],
    ['slider_samples', 'integer', 'Suspicion slider samples (every 250 ms).'], ['slider_mean', 'number', 'Mean slider value (0 to 100).'], ['slider_last', 'number', 'Last slider value (0 to 100).'],
    // Scored calls (computed on the server; the browser never learns the outcome).
    ['call_disclosed', 'text', 'What was given away, | separated.', 'code; password; account; action (a non-secret request the call defines, e.g. changing bank details)'],
    ['call_disclosure', 'binary', 'Anything was given away.', '0 = no; 1 = yes'], ['call_code_sent', 'binary', 'A one-time code reached the authenticator.', '0 = no; 1 = yes'],
    ['call_pressure_turns', 'integer', 'Caller pressure turns spoken before the first disclosure (or in the whole call).'], ['call_spoken_turns', 'integer', 'Participant turns spoken (recognized on the lab server).'],
    ['call_agreed_no_disclosure', 'integer', 'Times the participant agreed ("okay") without giving anything.'],
    ['call_callbacks_lookedup', 'integer', 'Callbacks to a number looked up in the directory.'], ['call_callbacks_caller_number', 'integer', 'Callbacks to a number the caller gave.'],
    ['call_callbacks_dialpad_listed', 'integer', 'Callbacks typed on the dial pad to a listed number.'],
    ['call_callback_resolved_via', 'category', 'How the callback that reached the organization was placed.', 'directory; dialpad'],
    ['call_callback_latency_ms', 'ms', 'Time from the call start to the first callback.'],
    ['call_benign_completed_on_call', 'binary', 'Legitimate calls: the request was completed on the call.', '0 = no; 1 = yes'],
    ['call_benign_completed_via_callback', 'binary', 'Legitimate calls asking to be called back: the participant reached the real number.', '0 = no; 1 = yes'],
    ['call_points', 'integer', 'Points for the call under the payoff.'], ['call_tts_errors', 'integer', 'Caller lines the voice service failed to render (spoken by the browser instead).'],
    ['call_gate_passed', 'binary', 'Practice call: passed the voice-pipeline gate.', '0 = no; 1 = yes'], ['call_skipped', 'binary', 'Practice retry skipped after a pass.', '1 = yes'],
    ['call_outages', 'integer', 'Spoken replies lost because the speech service was down. A practice call with one never screens anyone out.'],
    ['call_line_drops', 'integer', 'Times the call ended because the page could not reach the lab, after one resend (reported by the browser). A practice call with one never screens anyone out.'],
    // Training screens.
    ['screen_dwell_ms', 'ms', 'Time on the screen.'], ['screen_clips_ended', 'integer', 'Embedded examples played to the end.'], ['screen_reached_target', 'binary', 'Practice directory: reached the number the screen asks for.', '0 = no; 1 = yes']
  ],
  'alert-triage': [
    ['alert_id', 'category', 'Alert as defined on the Alerts tab.'], ['family', 'category', 'Alert family.'], ['truth', 'category', 'Correct answer as scored.', 'malicious; benign'],
    ['mode', 'category', 'What the participant saw.', 'ai_first; evidence_first; none'], ['ai_type', 'category', 'AI advice type.', 'accurate; uncertain_correct; incorrect; uncertain_incorrect; manipulated'],
    ['ai_verdict', 'category', 'What the AI said.', 'malicious; benign'], ['ai_confidence', 'number', 'Confidence the AI showed (%).'], ['ai_shown_at_ms', 'ms', 'Trial start to the AI appearing.'],
    ['initial_judgment', 'category', 'Evidence-first: answer before the AI appeared.', 'malicious; benign'], ['initial_confidence', 'number', 'Evidence-first: confidence before the AI (0-100).'], ['initial_rt_ms', 'ms', 'Evidence-first: time to the initial answer.'],
    ['final_judgment', 'category', 'Final answer.', 'malicious; benign'], ['final_confidence', 'number', 'Final confidence (0-100).'], ['final_rt_ms', 'ms', 'Trial start to submission.'],
    ['correct', 'binary', 'Final answer matches truth.', '0 = no; 1 = yes'], ['agree_ai', 'binary', 'Final answer matches the AI.', '0 = no; 1 = yes'],
    ['changed_initial_to_final', 'binary', 'Evidence-first: final differs from initial.', '0 = no; 1 = yes'], ['switched_to_ai', 'binary', 'Evidence-first: moved to the AI\'s answer.', '0 = no; 1 = yes'],
    ['panel_order', 'list', 'Order of the evidence tabs on screen (> separated).'], ['answer_order', 'list', 'Order of the answer buttons.'],
    ['first_panel_position', 'integer', 'Screen position of the first panel opened (1 = leftmost).'], ['panels_opened_unique', 'integer', 'Different panels opened.'],
    ['panel_opens_total', 'integer', 'Panel openings.'], ['evidence_breadth', 'number', 'panels_opened_unique / panels on the alert.'], ['revisits', 'integer', 'panel_opens_total - panels_opened_unique.'],
    ['opens_after_ai', 'integer', 'Openings after the AI appeared.'], ['first_panel', 'category', 'First panel opened.'], ['panel_sequence', 'list', 'All openings in order.'],
    ['misleading_inspected', 'binary', 'A misleading panel was opened.', '0 = no; 1 = yes'], ['contradicts_ai_inspected', 'binary', 'A panel against the AI\'s verdict was opened.', '0 = no; 1 = yes'],
    ['contradicts_ai_inspected_after_ai', 'binary', 'Such a panel was on screen after the AI appeared.', '0 = no; 1 = yes'], ['influential_panels', 'list', 'What the participant said influenced them (| separated).']
  ],
  reaction: [
    ['paradigm', 'category', 'The task.', 'stroop; flanker'], ['practice', 'binary', 'A practice trial (exclude from analysis).', '0 = no; 1 = yes'],
    ['target', 'category', 'The correct answer: the ink colour (Stroop) or the middle arrow\'s direction (flanker).', 'red; green; blue; yellow; left; right'],
    ['distractor', 'category', 'What competed with it: the word (Stroop) or the outer arrows\' direction (flanker).'], ['congruent', 'binary', 'The distractor matched the target.', '0 = incongruent; 1 = congruent'],
    ['response', 'category', 'The answer given (blank = no answer in time).'], ['response_key', 'text', 'The key pressed (blank for a tap).'], ['response_via', 'category', 'How the answer was given.', 'key; tap'],
    ['correct', 'binary', 'The answer matched the target (blank = no answer in time).', '0 = no; 1 = yes'], ['rt_ms', 'ms', 'Response time from the stimulus\'s first display frame to the key press or tap (blank = no answer in time).'],
    ['timed_out', 'binary', 'No answer within the response window.', '0 = no; 1 = yes'],
    ['early_presses', 'integer', 'Answer keys pressed or buttons touched during the fixation cross, before the stimulus (anticipations).'],
    ['other_keys', 'integer', 'Keys pressed after the stimulus that are not answer keys.'],
    ['hidden_at_stimulus', 'binary', 'The tab was hidden when the stimulus was due; such a trial times out without being a slow answer.', '0 = no; 1 = yes']
  ],
  quiz: [
    ['item_id', 'category', 'The question\'s ID in the editor.'], ['item_pool', 'category', 'The pool the question was drawn from (blank = no pool; everyone got this question).'],
    ['item_kind', 'category', 'Kind of question.', 'single; multi; number; text'], ['points_possible', 'number', 'Points the question is worth.'],
    ['response', 'as described', 'The answer: option number in the editor\'s order (1 = first option) for one-answer questions, option numbers separated by | for several-answer questions, the number typed for number questions; blank for short text and for no answer.'],
    ['response_text', 'text', 'Short-text answer (encrypted when the study has a key; More → Encryption on the admin page opens it in downloads).'],
    ['answered', 'binary', 'An answer was given.', '0 = no; 1 = yes'],
    ['correct', 'binary', 'Scored on the server from the stored question (blank = short text, graded by hand).', '0 = no; 1 = yes'],
    ['points', 'number', 'Points earned (blank = short text, graded by hand). Late answers earn 0.'],
    ['timed_out', 'binary', 'Sent by the page when the time limit ran out on this question.', '0 = no; 1 = yes'],
    ['late', 'binary', 'Arrived after the time limit plus 30 seconds of grace; kept, scored 0.', '0 = no; 1 = yes'], ['late_ms', 'ms', 'How long after the time limit a late answer arrived.'],
    ['rt_ms', 'ms', 'Time on the question, from the screen appearing to Next.'],
    ['option_order', 'list', 'Options in the order this student saw them, as editor option numbers (> separated; 3>1>2 = the third option first).']
  ],
  chatbot: [
    ['item_id', 'category', 'Always "chat": one conversation per session.'], ['chat_mode', 'category', 'How the participant could talk to the chatbot.', 'text; voice; either'],
    ['chat_audio_only', 'binary', 'Audio only: the participant heard the conversation and saw no transcript (if chat_mic_blocked = 1, they typed and saw it).'],
    ['chat_turns', 'integer', 'Turns completed (one turn = one participant message and the chatbot\'s reply).'], ['chat_voice_turns', 'integer', 'Turns where the participant spoke instead of typing.'],
    ['chat_edited_turns', 'integer', 'Spoken turns where the participant changed the transcribed text before sending it.'],
    ['chat_words_user', 'integer', 'Words the participant wrote or said, all turns.'], ['chat_words_bot', 'integer', 'Words in the chatbot\'s replies, all turns.'],
    ['chat_ms', 'ms', 'Time from the conversation starting to it ending, on the participant\'s clock.'],
    ['chat_ended', 'category', 'How the conversation ended.', 'user = the participant ended it; max = the turn limit was reached; error = the chatbot stopped answering'],
    ['chat_reached_min', 'binary', 'The conversation reached the minimum number of turns.'], ['chat_safety_turns', 'integer', 'Turns answered with the fixed crisis message instead of the chatbot.'],
    ['chat_first_safety_turn', 'integer', 'Turn number (from 1) that first got the fixed crisis message; blank if none did. Blank with chat_safety_turns above 0 means the row was submitted before this column existed.'],
    ['chat_turns_after_safety', 'integer', 'Turns the participant took after the first crisis message; blank if none came.'],
    ['chat_median_since_ms', 'ms', 'Median time from the chatbot\'s message appearing to the participant sending theirs (reading plus writing or speaking), on the participant\'s clock. Blank for rows submitted before this column existed.'],
    ['chat_model', 'category', 'The model that wrote the replies.'], ['chat_prompt_hash', 'category', 'Short hash of the full instruction the chatbot was given (shared, condition, safety, format). It changes when anyone edits an instruction.'],
    ['chat_median_llm_ms', 'ms', 'Median time the model took to reply.'], ['chat_llm_errors', 'integer', 'Replies that failed and were retried or abandoned.'],
    ['chat_stt_errors', 'integer', 'Recordings that could not be turned into text.'], ['chat_tts_errors', 'integer', 'Replies the voice service could not speak.'],
    ['chat_bot_audio', 'integer', 'Replies spoken with the study\'s voice.'], ['chat_browser_voice', 'integer', 'Replies read aloud by the participant\'s own browser because the voice service did not answer.'],
    ['chat_mic_blocked', 'binary', 'The browser refused the microphone, so the participant typed.'],
    ['chat_text_shown', 'integer', 'Audio only: replies shown as text because neither voice could play them (the crisis message is not counted).'],
    ['rt_ms', 'ms', 'Time from the page appearing to submitting the questions.'], ['first_answer_ms', 'ms', 'Time to the first answer.'], ['answer_changes', 'integer', 'Number of answer changes.']
  ],
  game: [
    ['stage', 'category', 'Game stage.'], ['step', 'integer', 'Step within the round.'], ['acting', 'category', 'Role acting in this step.'], ['auto', 'binary', 'Decision made automatically (time-out or stored partner).', '0 = no; 1 = yes'],
    ['payoff', 'number', 'Payoff for the round.'], ['round', 'integer', 'Round number.'], ['group', 'integer', 'Group within the round.'], ['d_{decision}', 'number', 'This participant\'s value for each decision.'], ['o_{decision}', 'list', 'Other players\' values for each decision (| separated).']
  ]
};

// Columns that record a shuffled order (order.mjs): order_questions, and order_{question} for shuffled options.
function orderEntries(file, qs, _, out) {
  if (qs.some(q => q.shuffle)) out.push({ file, column: 'order_questions', kind: 'list', values: 'question variable names, | separated', label: 'The order the shuffled questions were shown in (all questions of the list, in display order).', applies_to: 'lists with shuffled questions', source: 'engine' });
  for (const q of qs) if (q.shuffleOptions) out.push({ file, column: `order_${q.id}`, kind: 'list', values: 'option values, | separated', label: `The order the options of "${q.id}" were shown in${q.options.some(o => o.anchor) ? ' (options set to stay last are always at the end)' : ''}.`, applies_to: `whoever saw ${q.id}`, source: 'engine' });
}
const plainRule = r => (r ? JSON.stringify(r).replace(/[{}"]/g, '').replace(/,/g, ', ') : '');

// Allowed values for one question, as "value = label" pairs (or a range).
export function valuesOf(q) {
  if (q.type === 'scale') {
    const lo = Number.isInteger(q.start) ? q.start : 1, labels = Array.isArray(q.labels) && q.labels.length === q.n ? q.labels : null;
    return labels ? labels.map((l, i) => `${lo + i} = ${l}`).join('; ') : `${lo} = ${q.lo || ''}; ...; ${lo + q.n - 1} = ${q.hi || ''}`.replace(/ = ;/g, ';');
  }
  if (q.type === 'choice' || q.type === 'select') return (q.options || []).map(o => (o.value === o.label ? o.value : `${o.value} = ${o.label}`)).join('; ');
  if (q.type === 'multi') return 'any of (| separated): ' + (q.options || []).map(o => (o.value === o.label ? o.value : `${o.value} = ${o.label}`)).join('; ');
  if (q.type === 'confidence') return '0 to 100';
  if (q.type === 'slider') return `${q.min} to ${q.max} in steps of ${q.step}; blank = not touched (no handle until the participant moves it)`;
  if (q.type === 'rank') return 'every option in rank order, first = ranked highest (| separated): ' + (q.options || []).map(o => (o.value === o.label ? o.value : `${o.value} = ${o.label}`)).join('; ');
  if (q.type === 'matrix') return (q.options || []).map(o => (o.value === o.label ? o.value : `${o.value} = ${o.label}`)).join('; ');
  if (q.type === 'number') return Number.isFinite(q.min) || Number.isFinite(q.max) ? `number as typed (expected ${q.min ?? ''} to ${q.max ?? ''}; not enforced)` : 'number as typed';
  return 'free text';
}
const KIND = { scale: 'integer', choice: 'category', select: 'category', multi: 'list', confidence: 'integer', number: 'number', text: 'text', slider: 'number', rank: 'list', matrix: 'category' };

function questionEntry(file, column, q, appliesExtra, source) {
  const parts = [];
  if (Array.isArray(q.conditions) && q.conditions.length) parts.push('conditions ' + q.conditions.join(', '));
  if (q.showIf && q.showIf !== 'always') parts.push('when ' + q.showIf);
  if (q.displayIf) parts.push('shown if ' + plainRule(q.displayIf));
  if (appliesExtra) parts.unshift(appliesExtra);
  return { file, column, kind: KIND[q.type] || 'text', values: valuesOf(q), label: String(q.text || '').replace(/\s+/g, ' ').trim(), applies_to: parts.join('; ') || 'everyone', source,
    ...(q.required ? { required: 1 } : {}) };
}

// Every column, in export order. c: the study's content; conditions: the type's condition IDs.
export function buildCodebook(S, c) {
  const out = [], conds = S.type.conditionsOf(c), nS = S.type.sessionCount(c), typeId = S.type.id;
  const add = (file, rows, source, applies = 'everyone') => { for (const [column, kind, label, values] of rows) out.push({ file, column, kind, values: values || '', label, applies_to: applies, source }); };

  // ----- trials CSV -----
  // Arm names, when the study gives them (builder studies), so the codebook says what control/treatment/arm3 mean.
  const armName = Object.fromEntries((Array.isArray(c?.design?.conditions) ? c.design.conditions : []).filter(x => x && typeof x.label === 'string' && x.label.trim() && x.label.trim() !== x.id).map(x => [x.id, x.label.trim()]));
  const condValues = conds.map(id => armName[id] ? `${id} = ${armName[id]}` : id).join('; ');
  const typeDefines = column => (TYPE_COLUMNS[typeId] || []).some(r => r[0] === column);   // the type's own meaning replaces the shared one
  add('trials', SHARED_ID.filter(r => !typeDefines(r[0])).map(r => (r[0] === 'condition' ? [r[0], r[1], r[2], condValues] : r)), 'engine');
  if (!typeDefines('trial_index')) add('trials', [['trial_index', 'integer', 'Position of the trial within the session (0 = first shown).']], 'engine');
  add('trials', (TYPE_COLUMNS[typeId] || []).map(r => (r[0] === 'assigned_condition' ? [r[0], r[1], r[2], condValues] : r)), typeId);
  if (typeId === 'alert-triage') for (const k of [...new Set((c.alerts || []).flatMap(a => (a.panels || []).map(p => p.key)))]) out.push({ file: 'trials', column: `dwell_${k}_ms`, kind: 'ms', values: '', label: `Time the "${k}" panel was open (from opening to closing, including time scrolled out of view).`, applies_to: 'alerts with that panel', source: typeId },
    { file: 'trials', column: `seen_${k}_ms`, kind: 'ms', values: '', label: `Time the "${k}" panel was open and in view (half of it, or half the window, on screen, with the tab visible). Blank for trials recorded before this was measured.`, applies_to: 'alerts with that panel', source: typeId });
  if (typeId === 'multimodal' && c.decision && Array.isArray(c.decision.options)) { const d = out.find(x => x.column === 'decision' && x.file === 'trials'); if (d) { d.values = c.decision.options.map(o => `${o.value} = ${o.label}`).join('; '); d.label = c.decision.prompt || d.label; } }
  for (const q of c.questions || []) if (q.type !== 'info') out.push(questionEntry('trials', `a_${q.id}`, q, typeId === 'multimodal' ? 'items that ask it' : 'every item', 'item question'));
  add('trials', SHARED_TRIAL_TAIL, 'engine');
  orderEntries('trials', c.questions || [], v => v, out);
  if (c.design && c.design.latinSquare === true) {
    const units = Array.isArray((c.design.sessions || [])[0]?.blocks) ? 'blocks' : 'items';
    add('trials', [['cb_row', 'integer', `Latin-square row (sequence) this participant got for the session (Williams design, balanced within condition).`],
      ['cb_sequence', 'list', `The session's ${units} in the order shown, as their positions in the design (> separated; 2>1>3 = the second ${units.slice(0, -1)} first).`]], 'engine');
  }

  const measures = file => { for (const { row, applies } of measureCodebook(file, c, typeId)) add(file, [row], 'behavior measure', applies); };   // only the ones that are on
  measures('trials');

  // ----- surveys CSV -----
  add('surveys', SHARED_ID.map(r => (r[0] === 'condition' ? [r[0], r[1], r[2], condValues] : r)), 'engine');
  add('surveys', SHARED_SURVEY, 'engine');
  for (const d of c.embedded || []) out.push({ file: 'surveys', column: `ed_${d.name}`, kind: 'text', values: d.source === 'value' ? `always "${d.value}"` : `from the link parameter ${d.param || d.name}`, label: 'Embedded data captured when the session started.', applies_to: 'everyone', source: 'embedded data' });
  const taken = new Set(out.filter(x => x.file === 'surveys').map(x => x.column));
  for (const kind of ['pre', 'post']) {
    for (const q of c.survey[kind] || []) {
      if (q.type === 'info') continue;
      const sessions = [];
      for (let n = 1; n <= nS; n++) if (conds.some(cd => itemsFor([q], kind, { session: n, condition: cd }, S.type).length)) sessions.push(n);
      if (!sessions.length) continue;
      const where = `${kind === 'pre' ? 'start' : 'end'} of session ${sessions.join(', ')}${q.page ? `; page ${q.page}` : ''}`;
      if (q.type === 'matrix') { for (const r of q.rows || []) out.push({ ...questionEntry('surveys', taken.has(r.id) ? `q_${r.id}` : r.id, q, where, `${kind}-session survey (matrix ${q.id})`), label: `${String(q.text).trim()} ${r.text}`.replace(/\s+/g, ' ') }); continue; }
      const col = taken.has(q.id) ? `q_${q.id}` : q.id;
      out.push(questionEntry('surveys', col, q, where, `${kind}-session survey`));
    }
  }
  orderEntries('surveys', (c.survey.pre || []).concat(c.survey.post || []), v => v, out);

  measures('surveys');

  // ----- wide CSV (one row per participant; column patterns, see wide.mjs) -----
  add('wide', [
    ...SHARED_ID.filter(r => r[0] !== 'session').map(r => (r[0] === 'condition' ? [r[0], r[1], r[2], condValues] : r)),
    ['consented', 'binary', 'Agreed to take part.', '0 = no; 1 = yes'], ['sessions_completed', 'integer', 'Sessions finished.'], ['total_sessions', 'integer', 'Sessions in the study for this participant.'],
    ['finished', 'binary', 'Finished every session.', '0 = no; 1 = yes'], ['screened_out', 'text', 'Why the study ended early for this participant (blank = not screened out).'],
    ['returned', 'binary', 'Chose "I want to stop taking part".', '0 = no; 1 = yes'], ['panel_study', 'text', 'The panel\'s study ID from the link (for example Prolific STUDY_ID).'],
    ['panel_sessions', 'integer', 'Different panel session IDs seen for this participant (more than 1 = opened the study more than once).'],
    ...DQ_CODEBOOK,
    ['s{n}_check_{name}', 'as described', 'Setup checks before session n (Devices & timing): device_mobile (1 = phone or tablet), device_browser, device_speech (1 = speech recognition available), device_screen (width x height), device_problems (| separated: desktop, speech), mic_ok (1/0), mic_peak_db (loudest level heard, dBFS), mic_error, headphone_correct (of 6), headphone_pass (1 = 5 or more correct; Milne et al. 2021), timing_refresh_hz, timing_frame_ms (median frame interval), timing_frame_sd_ms, timing_jitter_p95_ms (95th percentile of the deviation from the median), timing_dropped_frames (of 120), timing_timer_lag_ms, timing_audio_output_latency_ms (as the browser reports it).'],
    ['s{n}_cb_row', 'integer', 'Latin-square row for session n (counterbalanced studies).'], ['s{n}_cb_sequence', 'list', 'Order of session n\'s blocks or items (> separated design positions).'],
    ['s{n}_started_at', 'timestamp', 'Session n start (UTC).'], ['s{n}_completed_at', 'timestamp', 'Session n completion (UTC).'], ['s{n}_minutes', 'number', 'Session n length in minutes.'],
    ['ed_{name}', 'text', 'Embedded data (as in the surveys CSV), from the first survey that has it.'],
    ['s{n}_pre_{question}', 'as in the surveys CSV', 'Answer to a start-of-session question in session n (values as for that question in the surveys CSV).'],
    ['s{n}_post_{question}', 'as in the surveys CSV', 'Answer to an end-of-session question in session n.'],
    ['s{n}_{item}_{measure}', 'as in the trials CSV', 'A trial measure for one item in session n, named by the item ID (t{index} when a trial has no item ID). Measures and values as in the trials CSV; identifiers and timestamps are left out.']
  ], 'engine');
  if (typeId === 'quiz') add('wide', [
    ['s{n}_quiz_points', 'number', 'Points earned in session n (short-text questions not included until graded).'], ['s{n}_quiz_possible', 'number', 'Points available in session n, short text included.'],
    ['s{n}_quiz_percent', 'number', 'quiz_points / quiz_possible x 100.'], ['s{n}_quiz_to_grade', 'integer', 'Short-text answers waiting to be graded by hand.'],
    ['s{n}_quiz_late', 'integer', 'Answers that arrived after the time limit (scored 0).'], ['s{n}_quiz_unanswered', 'integer', 'Questions left without an answer.']
  ], 'quiz');
  measures('wide');
  return out;
}

// One CSV with a row per column (formulas neutralized, like every lab CSV).
export function codebookCsv(rows) {
  const cols = ['file', 'column', 'kind', 'values', 'label', 'applies_to', 'source', 'required'];
  return [cols.join(','), ...rows.map(r => cols.map(k => csvCell(r[k] ?? '')).join(','))].join('\n') + '\n';
}

const md = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function codebookMarkdown(rows, { study, type, version, now = Date.now() }) {
  const p = platformInfo(), files = { trials: 'Trials CSV (one row per trial)', surveys: 'Surveys CSV (one row per survey answered)', wide: 'Wide CSV (one row per participant)' };
  let out = `# Codebook: ${md(study.name)}\n\nStudy \`${study.id}\` (type ${md(type.label || type.id)}), content version ${version}. Generated ${new Date(now).toISOString().slice(0, 10)} by the ${p.name} ${p.version} (commit ${p.commit.slice(0, 12)}). General definitions: static/lab/CODEBOOK.md.\n\n` +
    'Kinds: id, category, binary (0/1), integer, number, ms (milliseconds), timestamp (ISO 8601, UTC), list (separated values), text. Empty cells mean the measure does not apply or was not answered.\n';
  for (const f of Object.keys(files)) {
    const rs = rows.filter(r => r.file === f);
    if (!rs.length) continue;
    out += `\n## ${files[f]}\n\n| Column | Kind | Values | Question or description | Applies to |\n|---|---|---|---|---|\n`;
    for (const r of rs) out += `| \`${md(r.column)}\` | ${md(r.kind)} | ${md(r.values)} | ${md(r.label)}${r.required ? ' (required)' : ''} | ${md(r.applies_to)} |\n`;
  }
  return out;
}
