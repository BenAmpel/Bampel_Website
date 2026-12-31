// The test runner keeps production settings away from the tests (clean-env.mjs).
import assert from 'node:assert/strict';
import { cleanEnv } from './clean-env.mjs';
const env = { PATH: '/bin', HOME: '/h', LC_ALL: 'C', LAB_PYTHON: 'python3', LAB_DATA_KEY: 'x', LAB_ASR_URL: 'x', LAB_MAIL_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', ELEVENLABS_API_KEY: 'x', VC_ADMIN_KEY: 'x', ANY_LATER_SETTING: 'x' };
assert.deepEqual(cleanEnv(env), { PATH: '/bin', HOME: '/h', LC_ALL: 'C', LAB_PYTHON: 'python3' });
console.log('production settings are dropped; PATH, HOME, locale and LAB_PYTHON pass through');
