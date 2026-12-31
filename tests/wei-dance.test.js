import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('wei-dance H5 anchors only on tracked physical features, never fake-timer or textureless auto-lock', () => {
  const html = fs.readFileSync(path.join(ROOT, 'wei-dance.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'src', 'wei-dance.js'), 'utf8');

  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="scan-canvas"/);
  assert.match(html, /id="lock-badge"/);
  assert.match(html, /id="poster-loader"/);
  assert.match(html, /id="btn-tap-play"/);
  assert.match(html, /id="btn-audio"/);

  assert.match(js, /PhysicalAnchorTracker/);
  assert.match(js, /wei-holo-sbs-web\.mp4/);
  assert.match(js, /wei-dance\.m4a/);
  assert.match(js, /markFirstVideoFrame/);
  assert.match(js, /danceVideo\.setAttribute\('muted', ''\)/);
  assert.match(js, /lockWithGray/);
  assert.match(js, /pointToAnchorWorld/);
  assert.match(js, /enterScanning\('原物理位置已丢失/);

  // Must not contain the failed forced 2s fallback placement or card/GLB dependencies
  assert.doesNotMatch(js, /SCAN_TIMEOUT_MS|shouldTimeoutPlace|raycastFloorPlane|VisualPlaneScanner/);
  assert.doesNotMatch(js, /wei-card\.mind|mindar-image|GLTFLoader|wei-dancer\.glb/);
  assert.doesNotMatch(html, /ar-card-wei-dance/);
});

test('wei-dance hologram shader adds cyan rim, aura, floor glow and particles while keeping natural face RGB', () => {
  const js = fs.readFileSync(path.join(ROOT, 'src', 'wei-dance.js'), 'utf8');
  assert.match(js, /wei-holo-sbs-web\.mp4\?v=2/);
  assert.match(js, /uniform float uTime;/);
  assert.match(js, /col \+= holo \* rim \* 0\.34/);
  assert.match(js, /const AURA_FRAG/);
  assert.match(js, /const FLOOR_GLOW_FRAG/);
  assert.match(js, /const PARTICLE_COUNT = 36/);
  assert.match(js, /function updateHoloEffects\(t\)/);
  assert.match(js, /updateHoloEffects\(elapsed\)/);
  assert.match(js, /updateHoloEffects\(time \* 0\.001\)/);
  assert.match(js, /auraMesh\.geometry = nextGeo\.clone\(\)/);
});

test('Hologram SBS video, poster and AR QR code outputs exist', () => {
  const videoPath = path.join(ROOT, 'public', 'videos', 'wei-holo-sbs-web.mp4');
  assert.ok(fs.statSync(videoPath).size > 2_000_000);
  assert.ok(fs.statSync(path.join(ROOT, 'public/audio/wei-dance.m4a')).size > 50_000);
  assert.ok(fs.statSync(path.join(ROOT, 'public/videos/wei-dance-poster.jpg')).size > 20_000);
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
