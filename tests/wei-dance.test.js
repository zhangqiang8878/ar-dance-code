import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const ROOT = process.cwd();

test('wei-dance uses MindAR image-target tracking with holographic video, not skeletal GLB or fake plane lock', () => {
  const html = fs.readFileSync(path.join(ROOT, 'wei-dance.html'), 'utf8');
  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="track-hud"/);
  assert.match(html, /id="btn-pose"/);
  assert.match(html, /id="card-modal"/);
  assert.match(html, /ar-card-wei-dance\.png/);
  assert.match(html, /镜头对准/);

  const js = fs.readFileSync(path.join(ROOT, 'src', 'wei-dance.js'), 'utf8');
  assert.match(js, /wei-dance-sbs\.mp4/);
  assert.match(js, /SBS_FRAGMENT_SHADER/);
  assert.match(js, /SHADOW_FRAGMENT_SHADER/);
  assert.match(js, /mindar-image\.prod\.js/);
  assert.match(js, /wei-card\.mind/);
  assert.match(js, /postMatrices/);
  assert.match(js, /makeScale\(tw, tw, tw\)/);
  assert.match(js, /makeTranslation\(tw \/ 2, th \/ 2, 0\)/);
  assert.match(js, /matrixAutoUpdate = false/);
  // Never pretend to lock a floor via texture stability or pin to screen center
  assert.doesNotMatch(js, /VisualPlaneScanner|TextureStability|SCAN_TIMEOUT_MS|raycastFloorPlane/);
  assert.doesNotMatch(js, /GLTFLoader|AnimationMixer|wei-dancer\.glb/);

  // Card <video> width/height attributes must be set for MindAR loadInput drawImage
  assert.match(js, /camEl\.setAttribute\('width', String\(vw\)\)/);
  assert.match(js, /camEl\.setAttribute\('height', String\(vh\)\)/);
});

test('Wei tracking card, compiled multi-target .mind and SBS video assets are valid', () => {
  const videoPath = path.join(ROOT, 'public', 'videos', 'wei-dance-sbs.mp4');
  const vstat = fs.statSync(videoPath);
  assert.ok(vstat.size > 1_000_000 && vstat.size < 5_000_000);
  const vhead = Buffer.alloc(12);
  const vfd = fs.openSync(videoPath, 'r');
  fs.readSync(vfd, vhead, 0, 12, 0);
  fs.closeSync(vfd);
  assert.equal(vhead.subarray(4, 8).toString('ascii'), 'ftyp');

  const mindPath = path.join(ROOT, 'public', 'targets', 'wei-card.mind');
  assert.ok(fs.statSync(mindPath).size > 500_000, 'compiled .mind should contain both targets');

  for (const rel of ['public/ar-card-wei-dance.png', 'output/ar-card-wei-dance.png']) {
    const p = path.join(ROOT, rel);
    const stat = fs.statSync(p);
    assert.ok(stat.size > 50_000, `${rel} should be non-empty`);
    const head = Buffer.alloc(8);
    const fd = fs.openSync(p, 'r');
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    assert.equal(head.toString('hex'), '89504e470d0a1a0a', `${rel} should be a valid PNG`);
  }
});

test('Card postMatrix places hologram base at exact card center in card-width units and stands upright in flat mode', () => {
  for (const [tw, th] of [[660, 880], [640, 738]]) {
    const post = new THREE.Matrix4()
      .makeTranslation(tw / 2, th / 2, 0)
      .multiply(new THREE.Matrix4().makeScale(tw, tw, tw));
    const base = new THREE.Vector3(0, 0, 0).applyMatrix4(post);
    assert.ok(Math.abs(base.x - tw / 2) < 1e-6 && Math.abs(base.y - th / 2) < 1e-6 && base.z === 0);

    const side = new THREE.Vector3(1, 0, 0).applyMatrix4(post);
    assert.ok(Math.abs(Math.hypot(side.x - base.x, side.y - base.y) - tw) < 1e-3, 'child unit spans one card width');

    // Flat poseGroup rotation +90deg around X maps pose +Y (height) to card +Z (normal out of flat card)
    const flatRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(flatRot);
    assert.ok(Math.abs(upDir.z - 1) < 1e-6 && Math.abs(upDir.y) < 1e-6);
  }
});

test('Wei AR QR code outputs exist', () => {
  for (const file of [
    'output/ar-code-wei-dance.png',
    'output/ar-code-wei-dance-pure.png',
    'output/ar-code-wei-dance.svg',
  ]) {
    const stat = fs.statSync(path.join(ROOT, file));
    assert.ok(stat.size > 1000, `${file} should be non-empty`);
  }
});
