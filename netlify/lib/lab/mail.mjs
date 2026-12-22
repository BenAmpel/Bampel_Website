// Outbound email for the lab: researcher invitations, password reset links, and (later) participant sign-in codes,
// session reminders and alerts to the lab owner. One transactional provider, called with plain fetch (no SDK, so
// `npm run lab` still needs no install; see voicebot.mjs).
//
// Settings (Netlify environment variables, or .env.lab for `npm run lab`):
//   LAB_MAIL_PROVIDER   'resend' (default), 'postmark', or 'console' (local only: prints the message instead of sending it)
//   LAB_MAIL_API_KEY    the provider's API key (not needed for 'console')
//   LAB_MAIL_FROM       the sender, e.g. "CCAIR Behavioral Lab <lab@example.edu>"; use an address your university approves
//   LAB_MAIL_REPLY_TO   optional reply address (for example the lab director's inbox)
//   LAB_SITE_URL        optional site address for links (default: Netlify's URL, else the address the request came to)
//
// Without a provider the lab works as before: the console shows each link to copy and send, and nothing is emailed.
// Message text is never logged or stored. The activity log records only the kind of message and the address.
export const MAIL_TIMEOUT_MS = 8000;
const PROVIDERS = ['resend', 'postmark', 'console'];
const EMAIL_RE = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/;

export function mailSettings(env = {}) {
  const provider = String(env.LAB_MAIL_PROVIDER || 'resend').trim().toLowerCase();
  const from = String(env.LAB_MAIL_FROM || '').trim(), key = String(env.LAB_MAIL_API_KEY || '').trim();
  const replyTo = String(env.LAB_MAIL_REPLY_TO || '').trim();
  const ok = PROVIDERS.includes(provider) && (provider === 'console' || (!!key && !!from && !/[\r\n]/.test(from)));
  return { ok, provider, from: from || 'CCAIR Behavioral Lab <lab@localhost>', key, replyTo: /[\r\n]/.test(replyTo) ? '' : replyTo };
}
export const mailConfigured = env => mailSettings(env).ok;

// The address links in messages point at. An https address from the settings wins; the request's own origin is the fallback.
export function siteUrl(env = {}, origin = '') {
  for (const v of [env.LAB_SITE_URL, env.URL]) { const s = String(v || '').trim().replace(/\/+$/, ''); if (/^https?:\/\/[^\s/]+$/.test(s)) return s; }
  return String(origin || '').replace(/\/+$/, '');
}

// Sends one plain-text message. Never throws: returns { ok: true, id } or { ok: false, error }.
export async function sendMail(env, { to, subject, text }, fetchImpl = globalThis.fetch) {
  const s = mailSettings(env);
  if (!s.ok) return { ok: false, error: 'mail_off' };
  to = String(to || '').trim();
  subject = String(subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!EMAIL_RE.test(to) || to.length > 254) return { ok: false, error: 'bad_address' };
  if (!subject || !text) return { ok: false, error: 'empty' };
  if (s.provider === 'console') {   // local development: the message goes to the terminal running `npm run lab`
    console.log(`[lab mail] to ${to}: ${subject}\n${text}\n`);
    return { ok: true, id: 'console' };
  }
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'no_fetch' };
  const req = s.provider === 'postmark'
    ? { url: 'https://api.postmarkapp.com/email', headers: { 'x-postmark-server-token': s.key, accept: 'application/json' },
        body: { From: s.from, To: to, Subject: subject, TextBody: text, MessageStream: 'outbound', ...(s.replyTo ? { ReplyTo: s.replyTo } : {}) } }
    : { url: 'https://api.resend.com/emails', headers: { authorization: `Bearer ${s.key}` },
        body: { from: s.from, to: [to], subject, text, ...(s.replyTo ? { reply_to: s.replyTo } : {}) } };
  try {
    const r = await fetchImpl(req.url, { method: 'POST', headers: { 'content-type': 'application/json', ...req.headers }, body: JSON.stringify(req.body), signal: AbortSignal.timeout(MAIL_TIMEOUT_MS) });
    if (!r.ok) return { ok: false, error: `provider_${r.status}` };
    let j = {}; try { j = await r.json(); } catch { /* some providers answer with no body */ }
    return { ok: true, id: String(j.id || j.MessageID || '') };
  } catch (e) {
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}

const until = expiresAt => {
  const h = Math.max(1, Math.round((expiresAt - Date.now()) / 3600000));
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} hours`;
};

// The two researcher messages. Plain text, short, and no study details: the link is the only thing that matters.
export function linkMessage(kind, { name, url, expiresAt, by }) {
  const hello = `Hello${name ? ' ' + String(name).replace(/[\r\n]+/g, ' ').slice(0, 80) : ''},`;
  if (kind === 'invite') {
    return { subject: 'Your invitation to the CCAIR Behavioral Lab',
      text: `${hello}\n\n${by ? by + ' invited you' : 'You were invited'} to the CCAIR Behavioral Lab at Georgia State University. Open this link to choose your password. It works once and expires in ${until(expiresAt)}:\n\n${url}\n\nIf you did not expect this, you can ignore this message.\n` };
  }
  return { subject: 'Reset your CCAIR Behavioral Lab password',
    text: `${hello}\n\nOpen this link to choose a new password for the CCAIR Behavioral Lab. It works once and expires in ${until(expiresAt)}:\n\n${url}\n\nIf you did not ask for this, ignore this message. Your password stays the same.\n` };
}

// Bound to one request: the router makes one and passes it to the routes that send mail.
export function mailerFor(env = {}, fetchImpl = globalThis.fetch, origin = '') {
  const base = siteUrl(env, origin);
  return {
    configured: mailConfigured(env),
    url: path => base + path,
    send: msg => sendMail(env, msg, fetchImpl),
    // Emails an invitation or reset link that accounts.mjs issued. Returns { emailed: true } or { emailed: false, emailError }.
    async sendLink(kind, link, { email, name, by }) {
      if (!mailConfigured(env)) return { emailed: false };
      const m = linkMessage(kind === 'invite' ? 'invite' : 'reset', { name, url: base + link.path, expiresAt: link.expiresAt, by });
      const r = await sendMail(env, { to: email, ...m }, fetchImpl);
      return r.ok ? { emailed: true } : { emailed: false, emailError: r.error };
    },
  };
}
