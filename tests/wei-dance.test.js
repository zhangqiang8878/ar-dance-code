import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('wei-dance concise AR page and alpha-split video assets exist and are valid', () => {
  const htmlPath = path.join(ROOT, 'wei-dance.html');
  const jsPath = path.join(ROOT, 'src', 'wei-dance.js');
  const videoPath = path.join(ROOT, 'public', 'videos', 'wei-dance-sbs.mp4');
  const posterPath = path.join(ROOT, 'public', 'videos', 'wei-dance-poster.jpg');

  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="scan-canvas"/);

  const js = fs.readFileSync(jsPath, 'utf8');
  assert.match(js, /wei-dance-sbs\.mp4/);
  assert.match(js, /VisualPlaneScanner/);
  assert.match(js, /WorldCameraTracker/);

  const videoStat = fs.statSync(videoPath);
  assert.ok(videoStat.size > 500_000 && videoStat.size < 8_000_000, 'SBS video size should be mobile-friendly');
  // Verify ISO BMFF MP4 ftyp header
  const header = Buffer.alloc(12);
  const fd = fs.openSync(videoPath, 'r');
  fs.readSync(fd, header, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(header.subarray(4, 8).toString('ascii'), 'ftyp');

  assert.ok(fs.statSync(posterPath).size > 10_000, 'Poster image should exist');
});

test('wei-dance concise AR QR code outputs exist', () => {
  for (const file of [
    'output/ar-code-wei-dance.png',
    'output/ar-code-wei-dance-pure.png',
    'output/ar-code-wei-dance.svg',
  ]) {
    const stat = fs.statSync(path.join(ROOT, file));
    assert.ok(stat.size > 1000, `${file} should be non-empty`);
  }
});
