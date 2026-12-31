// Per-address limits on failed lookups (wrong participant codes, wrong access codes, wrong owner keys). Only failures are
// recorded, never successes, so a classroom sharing one address is not affected by its members' correct sign-ins. The address is
// stored only as a SHA-256 hash. Each failure is its own write-once key, so parallel requests never overwrite one another, and
// keys older than the window are removed.
import { createHash, randomBytes } from 'node:crypto';
import { setNew } from './store.mjs';

export const clientIp = req => String((req && req.headers && req.headers.get('x-nf-client-connection-ip')) || '').trim().slice(0, 100);
export const ipHash = ip => createHash('sha256').update(String(ip || '')).digest('hex').slice(0, 32);

// base: key prefix such as 'passcode-try/'. Keys are `${base}${ipHash}/${ms}-${random}`.
export async function failureCount(store, base, ip, now, windowMs) {
  const own = `${base}${ipHash(ip)}/`, since = now - windowMs, keys = await store.list(own);
  const at = k => Number(k.slice(own.length).split('-')[0]);
  const stale = keys.filter(k => !(at(k) >= since));
  if (stale.length) await Promise.all(stale.map(k => store.delete(k)));
  return keys.length - stale.length;
}

export const failureTime = key => Number(String(key).split('/').pop().split('-')[0]);

export async function recordFailure(store, base, ip, now, windowMs) {
  await setNew(store, `${base}${ipHash(ip)}/${now}-${randomBytes(4).toString('hex')}`, { at: now });
  // housekeeping: other addresses' expired keys, a few at a time. The time is the last path part, so keys written in the
  // earlier `${base}${ms}-${random}` form (no address part) are read and removed too. Housekeeping never fails the request.
  try {
    const all = await store.list(base), since = now - windowMs;
    const old = all.filter(k => !(failureTime(k) >= since)).slice(0, 50);
    if (old.length) await Promise.all(old.map(k => store.delete(k)));
  } catch { /* the next failure tries again */ }
}
