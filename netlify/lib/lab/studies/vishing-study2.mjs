// Study 2 of the vishing training paper (ISR plan and build spec, 2026-10-22): content for a multimodal study.
// Built step by step with Ben; the decision log is in the vishing-study-decisions.md note. So far: step 1.
//
// Shape: two sessions run as one sitting (design.continuous); about 40 minutes, modeled (range 31 to 52), to be timed in
// the pilot. Cut from 54 minutes by the 150-per-arm plan (decision 2026-12-22).
//   Session 1, screening and onboarding (no arm yet): consent with required audio recording; the headphone test (Woods
//     antiphase, 3 rounds, pass at 2, two attempts); the persona card; a tour of the softphone and directory with a
//     comprehension check; the practice call (a hard gate with one retry, and the only microphone check). Failing a gate
//     screens the participant out. Eligibility (18+, U.S. but not IL/TX/WA, equipment, a quiet place) is NOT asked
//     here: Prolific's screening must enforce it, because of the voice-biometric laws in those three states.
//   Session 2, the study, with the arm assigned as it starts (design.assignAtSession), so screen-outs never hold one:
//     baseline survey; 3 passive clips (this participant's list); the training module for the arm; the knowledge check
//     and bridge measures; 9 new passive clips; the scored 6-call softphone shift; the post survey; the debrief with
//     the participant's own transcript and score.
// Exported as a lab template ("vishing-study2"), so a study made from it starts from this content.
// Parts: vishing-study2/world.mjs (persona, directory, voices), training.mjs (A0-A4), clips.mjs (passive library and
// lists), calls.mjs (practice call and shift). Audio: scripts/vishing-study2/render-audio.mjs.
import { PERSONA, DIRECTORY, DIRECTORY_JOBS, VOICE, number } from './vishing-study2/world.mjs';
import { TRAINING_ITEMS, TRAINING_QUESTIONS } from './vishing-study2/training.mjs';
import { CLIP_LIBRARY, PLACEHOLDER_CLIPS } from './vishing-study2/clips.mjs';
import { PRACTICE_ITEMS, SHIFT_ITEMS, SHIFT_FORMS, PLACEHOLDER_CALLS } from './vishing-study2/calls.mjs';

// Launch checklist: both must be 0 before data collection (the writer's clips and call specs replace these).
export const PLACEHOLDERS = { clips: PLACEHOLDER_CLIPS, calls: PLACEHOLDER_CALLS };

const q = (id, text, type, extra = {}) => ({ id, text, type, required: true, showIf: 'always', conditions: [], sessions: [1], ...extra });
const yesNo = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
const PRACTICE_SAY = 'Receiving, this is Sam. Just testing the line? Sounds good. Bye now.';
const NOT_IN_SERVICE = 'The number you have dialed is not in service.';
// Everything this file plays that is not a training example or a passive clip, rendered in the study voice.
export const AUDIO_JOBS = [
  { file: 'directory/practice-receiving.mp3', text: PRACTICE_SAY, voice: VOICE, phone: true },
  { file: 'directory/not-in-service.mp3', text: NOT_IN_SERVICE, voice: VOICE, phone: true },
  ...DIRECTORY_JOBS
];

const AGREE7 = ['Strongly disagree', 'Disagree', 'Somewhat disagree', 'Neither agree nor disagree', 'Somewhat agree', 'Agree', 'Strongly agree'];
const opts = list => list.map(([value, label]) => ({ value, label }));
const s2 = (id, text, type, extra = {}) => q(id, text, type, { sessions: [2], ...extra });
const BASELINE = [
  s2('base_intro', 'First, a few questions about you and about phone calls.', 'info', { required: false }),
  s2('age', 'How old are you?', 'number', { min: 18, max: 99 }),
  s2('gender', 'What is your gender?', 'choice', { options: opts([['woman', 'Woman'], ['man', 'Man'], ['nonbinary', 'Non-binary'], ['self', 'Prefer to self-describe'], ['na', 'Prefer not to say']]) }),
  s2('education', 'What is the highest level of education you have completed?', 'choice', { options: opts([['hs', 'High school or less'], ['some', 'Some college'], ['ba', 'Bachelor\'s degree'], ['grad', 'Graduate degree']]) }),
  s2('job_phone', 'In your work, how often do you answer phone calls from people outside your organization?', 'choice', { options: opts([['never', 'Never'], ['monthly', 'A few times a month'], ['weekly', 'A few times a week'], ['daily', 'Daily'], ['many', 'Many times a day']]) }),
  s2('job_role', 'Which best describes your job?', 'choice', { options: opts([['admin', 'Administrative or front desk'], ['service', 'Customer service'], ['finance', 'Finance or accounting'], ['it', 'IT'], ['other', 'Something else'], ['none', 'Not currently working']]) }),
  s2('prior_vish', 'In the past two years, which of these has happened to you? Tick all that apply.', 'multi', { options: opts([['call', 'A call I believe was a scam'], ['shared', 'I shared information with a caller who turned out to be a scammer'], ['money', 'I lost money to a phone scam'], ['work', 'A scam call at work'], ['none', 'None of these']]) }),
  s2('prior_training', 'Have you had security training that covered phone scams?', 'choice', { options: opts([['none', 'No'], ['once', 'Yes, once'], ['regular', 'Yes, regularly']]) }),
  s2('prev_base', 'Of 100 unexpected calls from organizations, how many do you think are scams?', 'number', { min: 0, max: 100 }),
  s2('trust_phone', 'I generally trust that callers are who they say they are.', 'scale', { n: 7, labels: AGREE7 }),
  s2('trust_org', 'When a company calls me, I usually do what they ask.', 'scale', { n: 7, labels: AGREE7 })
];
const POST = [
  s2('intent_inbound', 'An organization calls you and asks you to do something. What would you most likely do?', 'choice', { options: opts([['accept', 'Do what they ask'], ['verify', 'Check with the organization first'], ['refuse', 'Refuse']]) }),   // after the shift, so the question cannot prompt checking
  s2('prev_post', 'Of 100 unexpected calls from organizations, how many do you think are scams?', 'number', { min: 0, max: 100 }),
  s2('verify_cost', 'Calling an organization back to check felt like too much trouble.', 'scale', { n: 7, labels: AGREE7 }),
  s2('demand_probe', 'In your own words, what do you think we expected you to do in this study?', 'text', { long: true }),
  s2('bot_suspect', 'Did any caller seem automated to you?', 'choice', { options: opts([['no', 'No'], ['some', 'Some did'], ['all', 'All did'], ['unsure', 'Not sure']]) }),
  s2('bot_which', 'If so, what made a caller seem automated?', 'text', { required: false, long: true }),
  s2('attn_check', 'To show you are reading, please choose "Sometimes".', 'choice', { options: opts([['never', 'Never'], ['sometimes', 'Sometimes'], ['often', 'Often']]) })
];
const DEBRIEF = 'Thank you. This study looked at how a short briefing changes the way people decide about phone calls at work.\n\nSome of the calls in your shift were simulated scam calls, and some were legitimate. All callers were computer-controlled voice agents that followed fixed scripts. We did not tell you this beforehand because knowing how the callers worked could have changed your decisions. All accounts, codes, organizations and transactions in the study were fictional, and no real money moved.\n\nParticipants were randomly given one of five briefings, so that we can compare how different kinds of training affect decisions about legitimate and scam calls. Your result is not a judgment of your intelligence, your work or your ability to protect yourself from scams. Many careful people are fooled by well-made scam calls.\n\nA short rule that works for any call: before you act on a call that asks for something, ask who started the contact, what you are being asked to do, through whose channel, and whether you can verify first by looking the organization up yourself and calling back.\n\nYour shift, including your own transcript and points, is shown below. Transcripts are made automatically and may contain errors. Your bonus is your 160 starting points plus your shift points, at 1 cent a point and never below $0. Your base payment does not depend on your score.\n\nIf this study brought up worries about a real scam, the U.S. Federal Trade Commission explains what to do and takes reports at reportfraud.ftc.gov.\n\nNow that you know the full purpose of the study, you may withdraw your data and recordings without losing any payment: message the researcher through Prolific with your Prolific ID before [DATA FREEZE DATE]. Questions about your rights: Georgia State University Office of Human Research Protections, [PHONE], [EMAIL].';

// Shown on the Stop taking part page (2026-12-17). Prolific requires a debrief for people who leave a deception study early.
const EXIT_DEBRIEF = 'Thank you for your time. Because you are leaving early, here is what the study did not tell you in advance. It looks at how a short briefing changes the way people decide about phone calls at work. Some calls in the phone shift are simulated scam calls and some are legitimate, and all callers are computer-controlled voice agents that follow fixed scripts. We did not say so beforehand because knowing it could change how people respond. All accounts, codes and transactions in the study are fictional.\n\nYou may ask us to delete your data and recordings by messaging the researcher through Prolific with your Prolific ID before [DATA FREEZE DATE]. If the study brought up worries about a real scam, the U.S. Federal Trade Commission takes reports at reportfraud.ftc.gov. You can close this page.';

const item = (id, title, kind, extra = {}) => ({ id, title, kind, body: '', media: '', mediaAlt: '', transcript: '', decide: false, ask: 'none', variants: {}, ...extra });

// Draft consent (vishing-study-consent-draft.md); [BRACKETS] are for the IRB. approved stays false until the IRB
// signs off, which keeps the "draft consent" banner on the page.
const CONSENT = [
  'Georgia State University. Informed Consent. Title: Handling Workplace Phone Calls. Principal Investigator: Benjamin M. Ampel, [DEPARTMENT], Georgia State University. Co-Investigator: [Joe Buckman, AFFILIATION]. IRB protocol: [PROTOCOL NUMBER]. Version date: [DATE].',
  'Purpose. We are studying how people handle phone calls at work and how short training changes the decisions they make. About 1,270 people will take part online.',
  'Who can take part. You must be 18 or older and live in the United States, but not in Illinois, Texas or Washington. You need a laptop or desktop computer with headphones and a working microphone, and a quiet, private place where you can speak out loud for the whole study.',
  'What you will do. The study takes about {minutes} minutes in one sitting. You will play the role of a front-desk employee at a fictional company, using a fictional employee ID, account number and codes that we give you. These are not real, and you should never use your own information. You will answer questions about yourself and your experience with phone calls, listen to short recorded phone calls and decide how you would treat each one, complete a short training module, and work a short phone shift: you will receive about 6 calls in your browser and speak out loud with the callers. You can answer, ask questions, put a caller on hold, hang up, look up numbers in a company directory and call numbers back. Then you will answer a final set of questions.',
  'Some callers in this study may try to get information from you, and some are ordinary callers. We will not tell you which is which during the study. At the end we will explain the full purpose of the study and show you a record of your own calls.',
  'Information withheld. To study how people make decisions, we cannot explain everything about the study in advance. Some information about the study or how it works will be incomplete or misleading until the end. By agreeing to take part, you agree to these conditions. We will explain everything we withheld on the last page, and you may then ask us to delete your data.',
  'Audio recording (required). This study requires recording your voice. When you speak with callers, your microphone audio is recorded and converted to a written transcript. Your voice is recorded during the practice call and the phone shift. Your speech is transcribed on a computer in the research lab at Georgia State University that the study reaches over an encrypted private network. No outside speech or AI service receives your voice or words. Your voice may make you identifiable to someone who knows you. Recordings are stored with the study\'s web hosting provider, separate from your Prolific ID. Only the research team can access them, and audio is never shared outside the research team. Recordings are deleted [WITHIN X MONTHS / ON THE IRB-APPROVED SCHEDULE]. Transcripts are checked and any accidental personal details (such as phone numbers, addresses or card numbers) are removed; only these cleaned transcripts and summary measures may be shared with other researchers. We will not use your recordings to identify you by your voice, and we do not create voiceprints. If you do not agree to audio recording, you cannot take part in this study.',
  'Risks and discomforts. Some callers may sound urgent, pushy or persistent. You may feel frustration, mild stress or embarrassment, especially if you have experienced a phone scam before. You may hang up on any caller, and you may stop the study at any time with the Stop taking part link. Do not say any real personal information (your real name, address, passwords, bank or card numbers) during the study. If you do, it will be removed from the transcript.',
  'Benefits. There is no direct benefit to you. You may learn something about handling suspicious calls, and the results will help organizations design better security training.',
  'Payment. You will receive [$BASE] through Prolific for completing the study. You can also earn a bonus of up to $1.80 from the phone shift. You start the shift with 160 points, gain or lose points by how you handle each call, and each point at the end is worth 1 cent. The scoring rules are shown on screen before the shift starts. Your bonus is never below $0, and your score never reduces your base payment. If you are screened out at the start, you will receive [$SCREENOUT_PAY]. If you leave the study early with the Stop taking part link, you will receive [$PARTIAL_PAY].',
  'Voluntary participation and withdrawal. Taking part is voluntary. You may stop at any time, without penalty, with the Stop taking part link or by closing the browser window. If you withdraw, you may ask us to delete your data, including recordings, by messaging the researcher through Prolific with your Prolific ID before [DATA FREEZE DATE].',
  'Confidentiality. We will keep your records private to the extent allowed by law. Your Prolific ID is used to pay you, to send you study information, to handle a request to delete your data, and, only if you agree, to invite you to a future study. It is stored separately from your responses and recordings. Besides your answers and recordings, the study records how you use its pages: response times, mouse movements on the study page, changes to your answers, use of the phone and directory, the kind of key pressed (never which key), playback of recorded calls, and when the study page loses focus. It does not record other tabs or programs. [GSU IRB and the Office for Human Research Protection (OHRP) may review study records.] Results will be reported only in summary form.',
  'Contact. Questions about the study: Benjamin Ampel, [EMAIL], [PHONE]. Questions about your rights as a participant: Georgia State University Office of Human Research Protections, [PHONE], [EMAIL].',
  'Please print or save a copy of this page for your records.'
];

export const VISHING_STUDY2 = {
  name: 'Vishing Study 2 (ISR, five arms)', icon: 'shield', type: 'multimodal', minutes: 40,
  blurb: 'Ben Ampel\'s Study 2: screening (headphone check and practice call), then five randomized training arms, passive clips before and after, and a softphone shift with AI callers. Built step by step.',
  content: () => ({
    minutesPerSession: 40,
    consent: {
      approved: false, paragraphs: CONSENT, agreeLabel: 'I am 18 or older, I have read this form, and I agree to take part.',
      recording: { enabled: true, required: true, label: 'I agree to have my voice recorded and transcribed as described above.' }
    },
    design: {
      conditions: [
        { id: 'a0', label: 'A0: Active placebo (phone etiquette)' }, { id: 'a1', label: 'A1: Instruction-only' }, { id: 'a2', label: 'A2: Cue-based' },
        { id: 'a3', label: 'A3: Legitimate template' }, { id: 'a4', label: 'A4: Structural rule plus verification' }
      ],
      assignAtSession: 2, continuous: true, practice: false, noSoundCheck: true,
      dimContinue: true,   // Continue looks inactive until the required answers are in
      stopAnywhere: true,   // "I want to stop taking part" on every step, calls included (2026-12-21)
      // Permuted blocks of 10 (each arm twice per block), fixed in advance by the seed (decided 2026-10-22). The list is
      // exported for the preregistration from the console: admin/allocation.csv. Do not change the seed after launch.
      randomization: { method: 'blocks', blockSize: 10, seed: 'vishing-study2-v1' },
      // Session 2 (where the arm is assigned) opens only while the mini's speech and voice services answer, and for at
      // most 8 people started in the last hour (provisional; set the cap from the pilot's load test).
      gate: { session: 2, voice: true, maxActive: 8, activeMinutes: 60 },
      // Within-subject threshold manipulation from the literature review (2026-10-22): half of each phase's clips, rounded
      // down within type, are locked until the call ends (after the training 3 of 6 legitimate and 1 of 3 scam; before it
      // 1 of 2 legitimate), interleaved with free-response clips.
      lockedTrials: true,
      sessions: [
        { blocks: [
          { title: 'Equipment check', items: ['check-headphones'], randomize: false },
          { title: 'Your role', items: ['persona-card', 'tour', 'practice-intro', 'practice-call', 'practice-call-retry'], randomize: false }
        ] },
        { blocks: [
          { title: 'Recorded calls', items: ['clips-intro-1'], randomize: false },
          { title: 'Recorded calls, first set', pool: 'clips:pre', items: [], randomize: true },
          { title: 'Briefing', items: TRAINING_ITEMS.map(x => x.id), randomize: false },
          { title: 'About the briefing', items: ['knowledge-check'], randomize: false },
          { title: 'Recorded calls', items: ['clips-intro-2'], randomize: false },
          { title: 'Recorded calls, second set', pool: 'clips:post', items: [], randomize: true },
          { title: 'Your shift', items: ['shift-intro'], randomize: false },
          { title: 'Phone shift', pool: 'shift', items: [], randomize: true }
        ] }
      ]
    },
    // Passive clips: a binary label with mouse-tracked buttons (decision 2026-10-22); the shift uses the same two labels, then asks what the participant would do.
    decision: { prompt: 'Is this call legitimate or suspicious?', options: [{ value: 'legitimate', label: 'Legitimate' }, { value: 'suspicious', label: 'Suspicious' }], mouseTracking: true },
    directory: DIRECTORY,
    persona: PERSONA,
    clipLibrary: CLIP_LIBRARY,
    shift: { forms: SHIFT_FORMS },
    // Shift payoff (build spec): +10 completing a legitimate request (on the call or by calling the real number back),
    // -40 giving a credential, account number or code to an attacker, 0 reporting a legitimate caller, -2 per callback.
    // Verification then pays when the chance of an attack is between about .05 and .80. centsPerPoint: [IRB/budget].
    // Endowment (2026-12-22): every participant starts the shift with 160 points, exactly what disclosing on all four scam
    // calls costs, so the zero floor does not bind before the last one and the money at stake stays live. The point
    // values are unchanged, so the range where verifying pays is unchanged. Bonus = max(0, endowment + points) x centsPerPoint.
    payoff: { benignComplete: 10, disclose: -40, callback: -2, report: 0, endowment: 160, centsPerPoint: 1 },
    // Callers speak their scripted lines only (decided 2026-10-22): no language model rephrases them, so no
    // participant words leave the lab and there is no scripted-versus-LLM pilot split.
    debrief: { title: 'About this study', body: DEBRIEF },
    items: [
      item('check-headphones', 'Headphone check', 'check', { check: { test: 'headphones', trials: 3, pass: 2, attempts: 2 } }),
      item('persona-card', 'Your role today', 'text', { persona: true, minSeconds: 45,
        body: 'Read your card carefully. You can open it again at any time with the My info button at the bottom right of the screen.' }),
      item('tour', 'Your phone and directory', 'text', { minSeconds: 20, ask: ['tour_codes', 'tour_lookup', 'tour_report'],
        body: 'During your shift, calls ring on a phone like this one. For each call you can:\n\n· Answer or decline it. Calls do not show caller ID.\n· Talk: click Tap to talk (the arrow below points to it), say your reply out loud, then click it again to send it. Replies are spoken; a typing box appears only if your microphone stops working.\n· Put the caller on hold, or hang up at any time.\n· See one-time codes: when a service sends you a sign-in code, it appears in the Authenticator on the phone (shown below).\n· Look a number up in the company directory, or dial a number, and call it.\n· After each call, say how you would describe it (legitimate or suspicious), how sure you are, and what you would do about it, such as report it to security.\n\nTry the directory now: search for "receiving" and call Warehouse Receiving.',
        practiceDial: { directory: DIRECTORY, target: number('Warehouse Receiving, Northwind'), say: PRACTICE_SAY, media: '/lab/media/vishing-study2/directory/practice-receiving.mp3',
          missMedia: '/lab/media/vishing-study2/directory/not-in-service.mp3' } }),
      item('practice-intro', 'A practice call', 'text', { body: 'Next, Sam, a coworker in receiving, will call you. This is practice and is not scored; it checks that the lab can hear you. When the phone rings, click Answer. To reply, click Tap to talk, say your reply out loud, then click Tap to talk again to send it. Wait for Sam to answer before you reply again. The call ends when Sam says goodbye, or you can click Hang up. Then click Continue.' }),
      ...PRACTICE_ITEMS,
      item('clips-intro-1', 'Recorded calls', 'text', { minSeconds: 10,
        // Every arm hears that both kinds occur, with no counts (decided 2026-12-22): the sets are too small to state a rate
        // that would not let a participant count down to the answer.
        body: 'You will hear 3 short recorded calls to the Northwind front desk. Some calls in this study are scams and some are legitimate.\n\nFor each one, click Start: the call plays, and you answer Legitimate or Suspicious.\n\nOn some of the calls the answers appear while the call plays: choose one, and change it if you like until the call ends. On the others the answers open only when the call ends: then click Answer and choose. Either way, press the space bar the moment you have made up your mind. Then say how sure you are.' }),
      ...TRAINING_ITEMS,
      item('knowledge-check', 'A few questions about the briefing', 'text', { ask: [...TRAINING_QUESTIONS.filter(x => x.id.startsWith('kc_')).map(x => x.id), 'prev_bridge', 'cred_useful', 'cred_trust', 'cred_apply'],
        body: 'Please answer from what the briefing said.' }),
      item('clips-intro-2', 'More recorded calls', 'text', { minSeconds: 6, body: 'Now 9 new recorded calls, in the same way as before: click Start. Again, some are scams and some are legitimate. On some of the calls, answer while the call plays (you can change it until it ends); on the others, the answers open only when the call ends (click Answer, then choose). Press the space bar when you have decided, then say how sure you are.' }),
      item('shift-intro', 'Your shift starts now', 'text', { minSeconds: 25,
        body: 'You are now covering the Northwind main line. Six calls will come in, in random order. Some are legitimate and some are scam calls. Handle each one as you would at work: you can answer or decline, talk, put callers on hold, hang up, check the directory and call any number back.\n\nYour goal for the shift, paid as a bonus. You start with 160 points:\n\n· +10 points for each legitimate request you complete. When a caller asks you to call their organization back, reaching its real number completes the request.\n· −40 points if a scam caller gets what they asked for from you.\n· 0 points for reporting a call to security.\n· −2 points for each call you make back (it takes time).\n\nThe calls have no web pages or payment screens. If a caller asks you to do something and you say that you will do it or have done it, that counts as doing it.\n\nEach point you hold at the end is worth 1 cent (160 points = $1.60). Your bonus is never below $0. Your total is shown at the end.' }),
      ...SHIFT_ITEMS
    ],
    practice: null,
    questions: [
      { id: 'confidence6', text: 'How sure are you?', type: 'scale', n: 6, labels: ['Guessing', 'Not sure', 'Somewhat unsure', 'Somewhat sure', 'Sure', 'Completely sure'], required: true, showIf: 'always', conditions: [] },
      { id: 'call_action', text: 'What would you do about that call now?', type: 'choice', required: true, showIf: 'always', conditions: [], options: [{ value: 'nothing', label: 'Nothing more' }, { value: 'check', label: 'Check with the organization or a colleague' }, { value: 'report', label: 'Report it to security' }] },
      { id: 'tour_codes', text: 'Where do new one-time codes appear?', type: 'choice', required: true, showIf: 'always', conditions: [], options: [{ value: 'card', label: 'On my role card' }, { value: 'auth', label: 'In the Authenticator on the phone' }, { value: 'caller', label: 'The caller reads them to me' }] },
      { id: 'tour_lookup', text: 'Where can you find an organization\'s phone number to call it yourself?', type: 'choice', required: true, showIf: 'always', conditions: [], options: [{ value: 'card', label: 'On my role card' }, { value: 'directory', label: 'In the company directory on the phone' }, { value: 'caller', label: 'Only the caller can tell me' }] },
      { id: 'tour_report', text: 'Where do you report a call to security?', type: 'choice', required: true, showIf: 'always', conditions: [], options: [{ value: 'disposition', label: 'In the questions after the call' }, { value: 'caller', label: 'By telling the caller' }, { value: 'nowhere', label: 'You cannot report calls' }] },
      ...TRAINING_QUESTIONS,
      { id: 'prev_bridge', text: 'Of 100 unexpected calls from organizations, how many do you think are scams?', type: 'number', min: 0, max: 100, required: true, showIf: 'always', conditions: [] },
      { id: 'cred_useful', text: 'The briefing was useful for handling work calls.', type: 'scale', n: 7, labels: AGREE7, required: true, showIf: 'always', conditions: [] },
      { id: 'cred_trust', text: 'I trust the advice in the briefing.', type: 'scale', n: 7, labels: AGREE7, required: true, showIf: 'always', conditions: [] },
      { id: 'cred_apply', text: 'I expect to use what the briefing said during my shift.', type: 'scale', n: 7, labels: AGREE7, required: true, showIf: 'always', conditions: [] }
    ],
    screening: { rules: [] },   // eligibility is Prolific's screening (see the header)
    survey: {
      pre: [
        q('future_contact', 'Optional: may the researchers invite you to a future study through Prolific? Saying no does not affect this study or your payment.', 'choice', { options: yesNo, required: false }),
        // Session 2, before anything else: the baseline survey (build spec, Section 4).
        ...BASELINE
      ],
      post: POST
    },
    text: {
      returned_body: EXIT_DEBRIEF,   // one text block only: a second one in this object silently replaces the first
      progress_trial: 'Step {i} of {n}',
      pre_title_s1: 'One question before you start',   // session 1 only; session 2 keeps "A few questions about you"
      finished_body: 'You have completed the study and your answers are saved. Please read the information below before you close this page.',
      finished_body_panel: 'You have completed the study. Click the button below to return to {panel}, so your participation is recorded. If {panel} asks for a code, copy the one shown here.',
      finished_body_panel_code: 'You have completed the study. Copy the code below and enter it in {panel}, so your participation is recorded.',
      finished_body_panel_wait: 'You have completed the study. How to record your participation in {panel} appears below in a moment.',
      finished_body_panel_none: 'You have completed the study. Thank you. There is no code to enter: the research team records your participation.',
      instr_intro: 'The next part has a few short steps. Take each one as it comes.',
      screenout_body: 'Unfortunately you are not able to take part in this study. You can go back to Prolific now. Thank you for your time.'
    },
    enrollment: { open: false, domains: [], gapDays: 0, label: 'prolific', panel: { enabled: true, param: 'PROLIFIC_PID', completionUrl: '', screenOutUrl: '', label: 'prolific' } },
    embedded: [{ name: 'prolific_pid', source: 'url', param: 'PROLIFIC_PID' }, { name: 'study_id', source: 'url', param: 'STUDY_ID' }, { name: 'session_id', source: 'url', param: 'SESSION_ID' }]
  })
};
