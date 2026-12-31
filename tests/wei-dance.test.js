import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('wei-dance H5 uses WebXR SLAM when supported and honest guidance otherwise (no card tracking or fake lock)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'wei-dance.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'src', 'wei-dance.js'), 'utf8');

  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="btn-start-xr"/);
  assert.match(html, /id="xr-overlay"/);
  assert.match(html, /id="mini-modal"/);

  assert.match(js, /wei-dance-sbs\.mp4/);
  assert.match(js, /SBS_FRAG/);
  assert.match(js, /immersive-ar/);
  assert.match(js, /requestHitTestSource/);
  assert.match(js, /placeInXr/);
  assert.match(js, /anchor\.position\.copy\(point\)/);
  assert.match(js, /getViewerPose\(xrRefSpace\)/);

  // Rejected tracking-card scheme and fake floor-stability anchoring must not come back
  assert.doesNotMatch(js, /wei-card\.mind|mindar-image|VisualPlaneScanner|TextureStability|raycastFloorPlane/);
  assert.doesNotMatch(js, /GLTFLoader|wei-dancer\.glb/);
  assert.doesNotMatch(html, /ar-card-wei-dance/);
});

test('Hologram SBS video and AR QR code outputs exist', () => {
  const videoPath = path.join(ROOT, 'public', 'videos', 'wei-dance-sbs.mp4');
  assert.ok(fs.statSync(videoPath).size > 1_000_000);
  const head = Buffer.alloc(12);
  const fd = fs.openSync(videoPath, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(head.subarray(4, 8).toString('ascii'), 'ftyp');

  for (const file of [
    'output/ar-code-wei-dance.png',
    'output/ar-code-wei-dance-pure.png',
    'output/ar-code-wei-dance.svg',
  ]) {
    assert.ok(fs.statSync(path.join(ROOT, file)).size > 1000);
  }
});
