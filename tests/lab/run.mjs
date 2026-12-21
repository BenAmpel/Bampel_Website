// Runs the lab study tests: node tests/lab/run.mjs (or npm run test:lab). No network or Netlify needed.
// Each file runs in its own process, several at a time (LAB_TEST_JOBS, default: the machine's cores, at most 8), and the
// results print in file order. Tests never see the machine's lab settings or keys (clean-env.mjs). The Netlify build runs
// this before publishing (netlify.toml), so a failing test stops a deploy.
import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv } from './clean-env.mjs';
const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter(f => f.endsWith('.test.mjs')).sort();
const jobs = Math.max(1, Number(process.env.LAB_TEST_JOBS) || Math.min(8, availableParallelism()));
const runOne = f => new Promise(done => {
  const p = spawn(process.execPath, [join(dir, f)], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', code => done({ f, ok: code === 0, out }));
});
const results = new Array(files.length);
let next = 0, printed = 0, failed = 0;
const flush = () => {
  while (printed < files.length && results[printed]) {
    const r = results[printed++];
    if (!r.ok) failed++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.f}`);
    if (!r.ok) console.log(r.out.split('\n').slice(-25).join('\n'));
  }
};
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
  while (next < files.length) { const i = next++; results[i] = await runOne(files[i]); flush(); }
}));
flush();
console.log(`${files.length - failed} of ${files.length} test files passed`);
process.exit(failed ? 1 : 0);
