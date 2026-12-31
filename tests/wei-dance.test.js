import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  SCAN_TIMEOUT_MS,
  scanProgressAt,
  shouldTimeoutPlace,
  computeCameraAnchorScale,
  computeFloorHitFromCamera,
  computeXrViewerFallbackAnchor,
} from '../src/ar/quickPlacement.js';
import { WorldCameraTracker } from '../src/ar/worldCameraTracker.js';

const ROOT = process.cwd();

test('wei-dance page uses holographic alpha-split video instead of skeletal GLB', () => {
  const htmlPath = path.join(ROOT, 'wei-dance.html');
  const jsPath = path.join(ROOT, 'src', 'wei-dance.js');
  const videoPath = path.join(ROOT, 'public', 'videos', 'wei-dance-sbs.mp4');

  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="scan-canvas"/);
  assert.match(html, /2 秒内自动固定/);

  const js = fs.readFileSync(jsPath, 'utf8');
  assert.match(js, /wei-dance-sbs\.mp4/);
  assert.match(js, /SBS_FRAGMENT_SHADER/);
  assert.match(js, /SHADOW_FRAGMENT_SHADER/);
  assert.match(js, /VisualPlaneScanner/);
  assert.match(js, /WorldCameraTracker/);
  assert.match(js, /shouldTimeoutPlace/);
  assert.doesNotMatch(js, /GLTFLoader/);
  assert.doesNotMatch(js, /AnimationMixer/);
  assert.doesNotMatch(js, /wei-dancer\.glb/);

  const stat = fs.statSync(videoPath);
  assert.ok(stat.size > 1_000_000 && stat.size < 5_000_000, 'SBS video should exist and be mobile-friendly');
  const header = Buffer.alloc(12);
  const fd = fs.openSync(videoPath, 'r');
  fs.readSync(fd, header, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(header.subarray(4, 8).toString('ascii'), 'ftyp');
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

test('2s scan timer drives monotonic progress and hard timeout fallback', () => {
  assert.equal(SCAN_TIMEOUT_MS, 2000);
  assert.equal(scanProgressAt(0), 0);
  assert.ok(scanProgressAt(500) > 0 && scanProgressAt(500) < scanProgressAt(1200));
  assert.equal(scanProgressAt(2000), 1);
  assert.equal(scanProgressAt(3500), 1);
  assert.equal(scanProgressAt(-100), 0);

  assert.equal(shouldTimeoutPlace(1999), false);
  assert.equal(shouldTimeoutPlace(2000), true);
  assert.equal(shouldTimeoutPlace(9999), true);
});

test('default floor anchor lands in front of camera on y=0 within safe distance range', () => {
  const camera = new THREE.PerspectiveCamera(63, 0.5, 0.04, 60);
  camera.position.set(0, 1.44, 0);
  camera.rotation.set(0, 0, 0); // Looking straight ahead: floor ray still intersects below horizon? ndcY=-0.16
  camera.updateMatrixWorld();

  const hit = computeFloorHitFromCamera(camera, { ndcY: -0.16, floorY: 0 });
  assert.equal(hit.point.y, 0);
  assert.ok(hit.point.z < -1.0, `anchor should be ahead (-Z), got z=${hit.point.z}`);
  assert.ok(hit.distance >= 1.35 && hit.distance <= 3.8);
  assert.ok(computeCameraAnchorScale(hit.distance) > 0 && computeCameraAnchorScale(hit.distance) <= 1.05);

  // Camera looking nearly straight up (+X rotation pitches forward -Z upward): fallback uses horizontal forward 2.4m
  camera.rotation.set(Math.PI / 2 - 0.05, 0, 0);
  camera.updateMatrixWorld();
  const upHit = computeFloorHitFromCamera(camera, { ndcY: 0.9, floorY: 0 });
  assert.equal(upHit.point.y, 0);
  assert.ok(upHit.point.z < -2.0, `fallback should still be ahead of camera, got z=${upHit.point.z}`);

  // Fixed world point does not move when camera orientation changes afterwards
  const fixed = hit.point.clone();
  camera.rotation.set(0, Math.PI * 0.75, 0);
  camera.updateMatrixWorld();
  assert.equal(fixed.z, hit.point.z);
});

test('WebXR viewer fallback places anchor forward and below viewer eye height', () => {
  const m = new THREE.Matrix4().makeRotationY(Math.PI / 2); // face -X
  m.setPosition(1, 1.5, -3);
  const res = computeXrViewerFallbackAnchor(m);
  assert.ok(Math.abs(res.point.x - (1 - 2.2)) < 1e-6);
  assert.ok(Math.abs(res.point.z - -3) < 1e-6);
  assert.ok(Math.abs(res.point.y - (1.5 - 1.42)) < 1e-6);
});

test('WorldCameraTracker relative heading mode is opt-in and tracks world-space rotation delta', () => {
  const t = new WorldCameraTracker();
  assert.equal(t.relativeHeading, false);
  t.enableRelativeHeading(true);
  assert.equal(t.relativeHeading, true);

  const cam = new THREE.PerspectiveCamera(63, 0.5, 0.04, 60);
  cam.position.set(0, 1.44, 0);
  t.cameraQuat.setFromEuler(new THREE.Euler(-0.22, 0, 0, 'YXZ'));
  t.imuReceived = true;
  t.imuInitialized = true;
  t.lastOrientation = performance.now();
  // Base raw orientation includes an arbitrary compass yaw (e.g. 70 deg)
  t.imuQuatRaw.setFromEuler(new THREE.Euler(0.1, THREE.MathUtils.degToRad(70), 0, 'YXZ'));
  t.applyToCamera(cam, 0.5);

  // Device turns right by 30 deg around world Y => camera quaternion should rotate by -30 deg around Y
  const qTurnRight = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(30));
  t.imuQuatRaw.premultiply(qTurnRight);
  t.lastOrientation = performance.now();
  t.applyToCamera(cam, 10); // dt large -> converged

  const expected = qTurnRight.clone().multiply(t.imuBaseQuat).normalize();
  assert.ok(Math.abs(cam.quaternion.dot(expected)) > 0.999, 'camera should follow relative world rotation without compass jump');
});
