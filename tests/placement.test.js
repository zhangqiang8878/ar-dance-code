import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Group } from 'three';
import { TextureStability, HorizontalHitWindow } from '../src/ar/placement.js';
import { WebXrWorldEngine } from '../src/ar/webxrWorldEngine.js';

const spread = Array.from({ length: 24 }, (_, i) => ({
  x: 14 + (i % 6) * 23, y: 44 + Math.floor(i / 6) * 20,
}));
const sample = (state, now, points = spread, allow = true, motion = 1) =>
  state.sample(now, points, 160, 120, points.length, 0.9, motion, allow);

test('blank and clustered textures cannot time out into placement', () => {
  for (const points of [[], spread.slice(0, 6), Array(26).fill(spread[0])]) {
    const s = new TextureStability();
    for (let ms = 0; ms < 8000; ms += 60) assert.equal(sample(s, ms, points), 0);
  }
});

test('stable texture requires sustained tracking and a downward viewpoint when available', () => {
  const s = new TextureStability();
  for (let t = 0; t < 1000; t += 60) sample(s, t);
  assert.equal(sample(s, 1020), 1);
  assert.equal(sample(s, 1080, spread, false), 0);
  assert.equal(sample(s, 1140), 0);
  assert.equal(sample(s, 1200, spread, true, 4), 0);
  assert.equal(sample(s, 2000), 0);
});

function pose(deg = 0, x = 0) {
  return new Matrix4().makeRotationX(deg * Math.PI / 180).setPosition(x, 0, -1.5).elements;
}
test('WebXR accepts only stable, upward horizontal hits', () => {
  const window = new HorizontalHitWindow();
  for (const angle of [90, 180, 16]) {
    for (let i = 0; i < 65; i++) assert.equal(window.sample(pose(angle), i * 16), false);
    assert.equal(window.ready, false);
  }
  for (let i = 0; i < 40; i++) window.sample(pose(10, Math.sin(i) * 0.01), i * 16);
  assert.equal(window.ready, true);
});

test('no placement during a slow sweep or intermittent hits', () => {
  const window = new HorizontalHitWindow();
  for (const step of [0.05, 0.005]) {
    for (let i = 0; i < 90; i++) {
      window.sample(pose(0, step * i), i * 16);
      assert.equal(window.ready, false);
    }
  }
  for (let i = 0; i < 120; i++) {
    window.sample(i % 20 === 0 ? null : pose(), i * 20);
    assert.equal(window.ready, false);
  }
  window.sample(pose(), 5000);
  assert.equal(window.ready, false);
});

test('XR engine keeps the dancer hidden until a stable hit and hides on tracking loss', () => {
  const engine = new WebXrWorldEngine({});
  engine.session = {};
  engine.hitTestSource = {};
  engine.reticle = new Group();
  engine.worldAnchor = new Group();
  engine.renderer = { render() {}, xr: { getCamera: () => new Group() } };
  engine.key = new Group();
  engine.rescanPlane();
  let matrix = pose(90);
  let viewer = {};
  const frame = {
    getViewerPose: () => viewer,
    getHitTestResults: () => [{ getPose: () => ({ transform: { matrix } }) }],
  };
  for (let i = 0; i < 60; i++) engine._renderFrame(frame, i * 20);
  assert.equal(engine.placed, false);
  matrix = pose();
  for (let i = 60; i < 95; i++) engine._renderFrame(frame, i * 20);
  assert.equal(engine.placed, true);
  for (const v of [null, { emulatedPosition: true }, {}]) {
    viewer = v;
    engine._renderFrame(frame);
    assert.equal(engine.worldAnchor.visible, !!v && !v.emulatedPosition);
  }
  engine.rescanPlane();
  assert.equal(engine.worldAnchor.visible, false);
  assert.equal(engine.hits.ready, false);
});
