// The lab landing page (static/lab/index.html) offers several widths of its pictures. Every file it names must exist,
// and each width descriptor must be the file's real pixel width, or the browser picks the wrong file and text goes soft.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../static', import.meta.url));
const html = readFileSync(`${root}/lab/index.html`, 'utf8');

// Pixel width from a WebP header (lossy, lossless or extended).
function webpWidth(buf) {
  const kind = buf.toString('ascii', 12, 16);
  if (kind === 'VP8 ') return buf.readUInt16LE(26) & 0x3fff;
  if (kind === 'VP8L') return (buf.readUInt16LE(21) & 0x3fff) + 1;
  if (kind === 'VP8X') return buf.readUIntLE(24, 3) + 1;
  throw new Error(`not a WebP file (${kind})`);
}

const sets = [...html.matchAll(/\bsrcset="([^"]+)"/g)].map(m => m[1]);
assert.ok(sets.length >= 7, 'the page lists its picture widths');
let files = 0;
for (const set of sets) {
  for (const entry of set.split(',')) {
    const [url, width] = entry.trim().split(/\s+/);
    assert.equal(`${webpWidth(readFileSync(root + url))}w`, width, url);
    files++;
  }
}
for (const [, url] of html.matchAll(/<img\b[^>]*?\bsrc="(\/[^"]+)"/g)) readFileSync(root + url);
console.log(`landing images: ${files} srcset files exist at their stated widths`);
