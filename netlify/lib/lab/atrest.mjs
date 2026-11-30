// CCAIR Behavioral Lab: optional protection of two server-side secrets at rest (a study's pepper and a researcher's
// authenticator secret).
//
// LAB_DATA_KEY (environment variable, optional): at least 32 random characters. When it is set, these secrets are stored
// encrypted (AES-256-GCM, with a separate key derived from LAB_DATA_KEY for each purpose), so a copy of the study store or
// of a backup does not contain them in readable form. When it is not set, nothing changes: the secrets are stored and read
// exactly as before. Records written before the key was set are read as they are and rewritten in encrypted form.
//
// Once set, LAB_DATA_KEY must never be changed or lost. The pepper's value is what participant IDs and tokens are computed
// from; without the key an encrypted pepper cannot be read, and participant IDs cannot be recomputed. A server that finds an
// encrypted secret and no usable key stops with an error instead of creating a replacement.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { setNew } from './store.mjs';

export const MIN_KEY_CHARS = 32;
export class AtRestError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

// The configured key, '' when none. A key that is set but too short is a configuration mistake, not "no key".
export function dataKey(env = process.env) {
  const k = env.LAB_DATA_KEY;
  if (k == null || k === '') return '';
  if (String(k).length < MIN_KEY_CHARS) throw new AtRestError('data_key_invalid', `LAB_DATA_KEY must be at least ${MIN_KEY_CHARS} characters.`);
  return String(k);
}

const keyCache = new Map();   // `${info}|${LAB_DATA_KEY}` -> derived key (HKDF is cheap but this runs on every request)
function derive(master, info) {
  const id = info + '|' + master;
  let k = keyCache.get(id);
  if (!k) { k = Buffer.from(hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.alloc(0), info, 32)); keyCache.set(id, k); if (keyCache.size > 16) keyCache.delete(keyCache.keys().next().value); }
  return k;
}

// 'v1:' + base64url(iv(12) | ciphertext | tag(16)). aad ties a value to the place it is stored.
export function wrap(master, info, aad, plain) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', derive(master, info), iv);
  c.setAAD(Buffer.from(String(aad), 'utf8'));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64url');
}
export function unwrap(master, info, aad, wrapped) {
  const s = String(wrapped || '');
  if (!s.startsWith('v1:')) throw new AtRestError('data_key_wrong', 'Unrecognized stored format.');
  const b = Buffer.from(s.slice(3), 'base64url');
  if (b.length < 12 + 16) throw new AtRestError('data_key_wrong', 'Stored value is too short.');
  try {
    const d = createDecipheriv('aes-256-gcm', derive(master, info), b.subarray(0, 12));
    d.setAAD(Buffer.from(String(aad), 'utf8')); d.setAuthTag(b.subarray(b.length - 16));
    return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString('utf8');
  } catch { throw new AtRestError('data_key_wrong', 'LAB_DATA_KEY does not match the stored value.'); }
}

// ---------- the study pepper (meta/pepper) ----------
const PEPPER_INFO = 'lab pepper v1';
// The associated data is a fixed label, not the store's name, so a pepper restored from a backup into a store with another
// name still opens with the same key.
const PEPPER_AAD = 'pepper';
const seen = new Map();   // key + wrapped record -> value: the unwrapped pepper is not recomputed on every call
const remember = (store, master, w, v) => { seen.set(master + '|' + w, v); if (seen.size > 500) seen.delete(seen.keys().next().value); return v; };

async function readRec(store) {
  if (store.getMeta) { const r = await store.getMeta('meta/pepper'); return r ? { data: r.data, etag: r.etag } : null; }
  const d = await store.get('meta/pepper'); return d ? { data: d } : null;
}
function openPepper(store, d, master) {
  if (!master) throw new AtRestError('data_key_required', 'This study\'s pepper is stored encrypted and LAB_DATA_KEY is not set.');
  const id = master + '|' + d.wrapped;
  if (seen.has(id)) return seen.get(id);
  return remember(store, master, d.wrapped, unwrap(master, PEPPER_INFO, PEPPER_AAD, d.wrapped));
}

// The pepper's value (hex string), or null when the study has none and create is false. The value never changes: a new one
// is only written if none exists (write-once), and an existing one is only ever re-stored in encrypted form.
export async function getPepper(store, create = false, env = process.env) {
  const master = dataKey(env);
  let cur = await readRec(store);
  if (!cur && create) {
    const value = randomBytes(32).toString('hex'), createdAt = Date.now();
    let rec = { value, createdAt };
    if (master) { const wrapped = wrap(master, PEPPER_INFO, PEPPER_AAD, value); rec = { wrapped, createdAt }; remember(store, master, wrapped, value); }
    await setNew(store, 'meta/pepper', rec);
    cur = await readRec(store);
  }
  if (!cur) return null;
  const d = cur.data;
  if (d.wrapped) return openPepper(store, d, master);
  if (!d.value) return null;
  if (master) {   // upgrade in place: same value, compare-and-set so a concurrent writer is never overwritten
    try {
      const rec = { wrapped: wrap(master, PEPPER_INFO, PEPPER_AAD, d.value), createdAt: d.createdAt };
      if (store.setIf && cur.etag !== undefined) { if (await store.setIf('meta/pepper', rec, { etag: cur.etag })) remember(store, master, rec.wrapped, d.value); }
    } catch (e) { console.error('pepper upgrade skipped', e && e.code); }
  }
  return d.value;
}

// ---------- a researcher's authenticator secret (accounts/{id}: totp, totpPending) ----------
const TOTP_INFO = 'lab totp v1';
const totpAad = accountId => 'totp|' + accountId;
// A stored authenticator secret as { secret } (no key set, as before) or { wrapped } (key set).
export function sealTotp(accountId, secret, env = process.env) {
  const master = dataKey(env);
  return master ? { wrapped: wrap(master, TOTP_INFO, totpAad(accountId), secret) } : { secret };
}
// The secret held by a stored { secret } or { wrapped } object; throws when it is encrypted and the key is missing or wrong.
export function openTotp(accountId, o, env = process.env) {
  if (!o) return null;
  if (!o.wrapped) return o.secret || null;
  const master = dataKey(env);
  if (!master) throw new AtRestError('data_key_required', 'An authenticator secret is stored encrypted and LAB_DATA_KEY is not set.');
  return unwrap(master, TOTP_INFO, totpAad(accountId), o.wrapped);
}
export const needsUpgrade = (o, env = process.env) => !!(o && !o.wrapped && o.secret && dataKey(env));
