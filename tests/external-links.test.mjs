// Unit test for the domain comparison in scripts/check-external-links.mjs. Run: node --test tests/external-links.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { registrableDomain, sameSite } from '../scripts/check-external-links.mjs';

test('registrableDomain', () => {
  assert.equal(registrableDomain('www.nist.gov'), 'nist.gov');
  assert.equal(registrableDomain('csrc.nist.gov'), 'nist.gov');
  assert.equal(registrableDomain('example.com'), 'example.com');
  assert.equal(registrableDomain('www.ncsc.gov.uk'), 'ncsc.gov.uk');
  assert.equal(registrableDomain('cam.ac.uk'), 'cam.ac.uk');
  assert.equal(registrableDomain('www.cl.cam.ac.uk'), 'cam.ac.uk');
});

test('sameSite accepts www and org subdomains', () => {
  assert.ok(sameSite('https://nist.gov/x', 'https://www.nist.gov/y'));
  assert.ok(sameSite('https://www.nist.gov/', 'https://csrc.nist.gov/'));
  assert.ok(sameSite('https://example.co.uk/', 'https://www.example.co.uk/a'));
});

test('sameSite rejects different organisations', () => {
  assert.ok(!sameSite('https://nist.gov/', 'https://example.com/'));
  assert.ok(!sameSite('https://www.ox.ac.uk/', 'https://www.cam.ac.uk/'));
  assert.ok(!sameSite('https://a.gov.uk/', 'https://b.gov.uk/'));
  assert.ok(!sameSite('https://example.com/', 'https://example.com.evil.net/'));
});
