// Test setup: a study takes no real sign-ups without a sealing key unless its owner chose that (meta/unsealed-ok,
// written by the owner's "run without a key" choice). Tests that sign participants up without testing encryption use these.
export const allowUnsealed = store => store.set('meta/unsealed-ok', { reason: 'owner', by: 'test', at: 0 });
// Over HTTP: the same owner choice, through the admin route.
export async function allowUnsealedHttp(call, adminPath, key) {
  const r = await call(adminPath + 'seal-set', { key, body: { allowUnsealed: true, confirm: 'NO KEY' } });
  if (!(r.json && r.json.ok)) throw new Error('allowUnsealed failed: ' + (r.text || JSON.stringify(r)));
}
